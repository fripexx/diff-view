import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CONFIG_FILE, formatPlan, loadConfig, openReview, scan } from '@archview/analyzer';
import { checkGraph, isPlanMet } from '@archview/core';
import { countActive, formatCheck } from './check-summary.js';
import { openBrowser, startServer } from './http/serve.js';
import { formatComparison, formatPlans } from './plan-summary.js';
import { findPlan, openProject } from './project.js';
import { formatReview } from './review-summary.js';
import { formatSummary } from './summary.js';

const USAGE = `Використання:
  archview scan <шлях> [--out <файл>]
  archview check <шлях> [--config <файл>] [--out <файл>]
  archview diff <шлях> [--base <гілка>] [--head <гілка>] [--config <файл>] [--out <файл>]
  archview open <шлях> [--base <гілка>] [--head <гілка>] [--config <файл>] [--mode <режим>] [--port <номер>] [--no-open]
  archview plan <шлях> [--plan <номер>] [--out <файл>]
  archview compare <шлях> [--plan <номер>] [--base <гілка>] [--head <гілка>] [--out <файл>]

  scan    граф архітектури
  check   правила архітектури; код виходу 1, якщо є помилки
  diff    що змінилося в head відносно спільного предка з base
  open    екран у браузері, доступний лише з цього компʼютера; зупинити: Ctrl+C
  plan    збережені плани архітектури; з --plan показує один, з --out записує його у файл
  compare чи робить гілка те, що в плані, типово в останньому; код виходу 1, якщо ні

  <шлях>            папка проєкту; інструмент її лише читає
  --base <гілка>    гілка або коміт, типово main
  --head <гілка>    гілка або коміт, типово поточний коміт
  --config <файл>   інший файл замість ${CONFIG_FILE} у проєкті
  --out <файл>      записати результат у JSON, а план у YAML
  --port <номер>    порт екрана, типово 4400 або вільний
  --no-open         не відкривати браузер, лише показати адресу
  --mode <режим>    що відкрити першим: review або design
  --plan <номер>    номер збереженого плану або шлях до spec.yaml
  --help            ця довідка`;

/** Options that each command understands besides --help. */
const COMMANDS: Record<string, readonly string[]> = {
  scan: ['out'],
  check: ['config', 'out'],
  diff: ['base', 'head', 'config', 'out'],
  open: ['base', 'head', 'config', 'port', 'no-open', 'mode'],
  plan: ['base', 'config', 'plan', 'out'],
  compare: ['base', 'head', 'config', 'plan', 'out'],
};

class UsageError extends Error {}

function readArguments(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        base: { type: 'string' },
        head: { type: 'string' },
        config: { type: 'string' },
        out: { type: 'string', short: 'o' },
        port: { type: 'string' },
        mode: { type: 'string' },
        plan: { type: 'string' },
        'no-open': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

function saveText(file: string, text: string): void {
  const out = resolve(file);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  console.log(`Записано: ${out}`);
}

function save(file: string | undefined, value: unknown): void {
  if (file !== undefined) saveText(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function run(args: string[]): Promise<void> {
  const { values, positionals } = readArguments(args);
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const [command, path, ...rest] = positionals;
  if (command === undefined) throw new UsageError('Не вказано команду');
  const allowed = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (!allowed) throw new UsageError(`Невідома команда: ${command}`);
  const extra = Object.keys(values).find((name) => !allowed.includes(name));
  if (extra !== undefined) throw new UsageError(`Команда ${command} не має параметра --${extra}`);
  if (path === undefined) throw new UsageError('Не вказано шлях до проєкту');
  if (rest.length > 0) throw new UsageError(`Зайві аргументи: ${rest.join(' ')}`);
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new UsageError(`Папку не знайдено: ${resolve(path)}`);
  }
  if (values.config !== undefined && !statSync(values.config, { throwIfNoEntry: false })?.isFile()) {
    throw new UsageError(`Файл не знайдено: ${resolve(values.config)}`);
  }

  if (command === 'open') {
    const { base = 'main', head = 'HEAD', config, port, mode = 'review' } = values;
    if (mode !== 'review' && mode !== 'design') {
      throw new UsageError(`Режим має бути review або design: ${mode}`);
    }
    if (port !== undefined && !/^\d{1,5}$/.test(port)) {
      throw new UsageError(`Порт має бути числом: ${port}`);
    }
    const server = await startServer(
      { path, base, head, ...(config === undefined ? {} : { config }) },
      port === undefined ? undefined : Number(port),
    );
    const url = mode === 'design' ? `${server.url}?mode=design` : server.url;
    console.log(`Екран: ${url}\nЗупинити: Ctrl+C`);
    if (!values['no-open']) openBrowser(url);
    return;
  }

  const started = performance.now();
  const finish = (summary: string, result: unknown): void => {
    const elapsed = performance.now() - started;
    console.log(`${summary}\n\nЧас: ${Math.round(elapsed)} мс`);
    save(values.out, result);
  };

  if (command === 'plan' || command === 'compare') {
    const { base = 'main', head = 'HEAD', config } = values;
    const project = openProject({ path, base, ...(config === undefined ? {} : { config }) });
    const design = project.design();
    if (command === 'compare') {
      const { id } = project.reviews.review(base, head);
      const comparison = design.compare(findPlan(design, values.plan), project.reviews.opened(id)!);
      finish(formatComparison(comparison), comparison);
      if (!isPlanMet(comparison)) process.exitCode = 1;
    } else if (values.plan === undefined && values.out === undefined) {
      console.log(formatPlans(design.plans(), design.folder));
    } else {
      const text = formatPlan(findPlan(design, values.plan));
      if (values.out === undefined) console.log(text.trimEnd());
      else saveText(values.out, text);
    }
  } else if (command === 'scan') {
    const graph = scan(path);
    finish(formatSummary(graph), graph);
  } else if (command === 'check') {
    const config = loadConfig(values.config ?? join(path, CONFIG_FILE));
    const graph = scan(path, { preset: config.preset });
    const result = checkGraph(graph, config.rules, config.exceptions);
    finish(formatCheck(result, config.rules), result);
    if (countActive(result.violations, 'error') > 0) process.exitCode = 1;
  } else {
    const { base, head, config } = values;
    const opened = openReview(path, {
      ...(base === undefined ? {} : { base }),
      ...(head === undefined ? {} : { head }),
      ...(config === undefined ? {} : { config }),
    });
    finish(formatReview(opened.review, opened.config.rules), opened.review);
  }
}

try {
  await run(process.argv.slice(2));
} catch (error) {
  const usage = error instanceof UsageError;
  console.error(`Помилка: ${(error as Error).message}${usage ? `\n\n${USAGE}` : ''}`);
  process.exitCode = 2;
}
