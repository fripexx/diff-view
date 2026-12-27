import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CONFIG_FILE, formatPlan, loadConfig, openReview, scan } from '@archview/analyzer';
import { checkGraph, isPlanMet } from '@archview/core';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { checkEdit, toHookOutput } from './claude/hook.js';
import { createMcpServer } from './claude/mcp.js';
import { formatSettings } from './claude/settings.js';
import { countActive, formatCheck } from './check-summary.js';
import { factsOf } from './design/design.js';
import { openBrowser, startServer } from './http/serve.js';
import { formatComparison, formatPlans } from './plan-summary.js';
import { findPlan, openProject } from './project.js';
import { formatReview } from './review-summary.js';
import { showOnScreen } from './screen/remote.js';
import { screenViewSchema } from './screen/view.js';
import { formatSummary } from './summary.js';

const USAGE = `Використання:
  archview scan <шлях> [--out <файл>]
  archview check <шлях> [--config <файл>] [--out <файл>]
  archview diff <шлях> [--base <гілка>] [--head <гілка>] [--config <файл>] [--out <файл>]
  archview open <шлях> [--base <гілка>] [--head <гілка>] [--config <файл>] [--mode <режим>] [--port <номер>] [--no-open]
  archview show <шлях> [--view tree|floors|scheme] [--mode <режим>] [--links all|usual] [--highlight changes|violations|dead-ends] [--direction right|left|down|up] [--weight on|off] [--module <модуль>] [--file <файл>] [--port <номер>] [--no-open]
  archview plan <шлях> [--plan <номер>] [--out <файл>]
  archview compare <шлях> [--plan <номер>] [--base <гілка>] [--head <гілка>] [--out <файл>]
  archview claude <шлях> [--base <гілка>]
  archview mcp <шлях> [--base <гілка>] [--config <файл>]
  archview hook <шлях> [--base <гілка>] [--config <файл>]

  scan    граф архітектури
  check   правила архітектури; код виходу 1, якщо є помилки
  diff    що змінилося в head відносно спільного предка з base
  open    екран у браузері, доступний лише з цього компʼютера; зупинити: Ctrl+C
  show    змінити вигляд уже відкритого екрана; чернетку й файли не змінює
  plan    збережені плани архітектури; з --plan показує один, з --out записує його у файл
  compare чи робить гілка те, що в плані, типово в останньому; код виходу 1, якщо ні
  claude  надрукувати налаштування для Claude Code; нічого не встановлює
  mcp     MCP-сервер для Claude Code через стандартні потоки
  hook    перевірка після правки файлу; подію PostToolUse читає зі стандартного вводу

  <шлях>            папка проєкту; інструмент її лише читає
  --base <гілка>    гілка або коміт, типово main
  --head <гілка>    гілка або коміт, типово поточний коміт
  --config <файл>   інший файл замість ${CONFIG_FILE} у проєкті
  --out <файл>      записати результат у JSON, а план у YAML
  --port <номер>    порт екрана, типово 4400 або вільний
  --no-open         не відкривати браузер, лише показати адресу
  --mode <режим>    що відкрити першим: review або design
  --view <вигляд>   tree: 3D-дерево; floors: поверхи (також 3d і 2d); scheme: схема з картками
  --links <які>     all: усі звʼязки; usual: лише важливі
  --highlight <що>  changes, violations або dead-ends
  --direction <куди> напрямок схеми від app до shared: right, left, down або up
  --weight <стан>    висота карток схеми за кількістю рядків коду: on або off
  --module <модуль> вибрати модуль, наприклад features/share; порожнє значення знімає вибір
  --file <файл>     відкрити файл, шлях від кореня проєкту
  --plan <номер>    номер збереженого плану або шлях до spec.yaml
  --help            ця довідка`;

/** Options that each command understands besides --help. */
const COMMANDS: Record<string, readonly string[]> = {
  scan: ['out'],
  check: ['config', 'out'],
  diff: ['base', 'head', 'config', 'out'],
  open: ['base', 'head', 'config', 'port', 'no-open', 'mode'],
  show: ['view', 'mode', 'links', 'highlight', 'direction', 'weight', 'module', 'file', 'port', 'no-open'],
  plan: ['base', 'config', 'plan', 'out'],
  claude: ['base'],
  mcp: ['base', 'config'],
  hook: ['base', 'config'],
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
        view: { type: 'string' },
        links: { type: 'string' },
        highlight: { type: 'string' },
        direction: { type: 'string' },
        weight: { type: 'string' },
        module: { type: 'string' },
        file: { type: 'string' },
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

  if (values.port !== undefined && !/^\d{1,5}$/.test(values.port)) {
    throw new UsageError(`Порт має бути числом: ${values.port}`);
  }

  if (command === 'show') {
    const { view, mode, links, highlight, direction, weight, module, file, port } = values;
    const wanted = screenViewSchema.safeParse({
      ...{ view, mode, links, highlight, direction, weight, module: module === '' ? null : module },
      file: file?.replaceAll('\\', '/'),
    });
    if (!wanted.success) {
      const [issue] = wanted.error.issues;
      const [option] = issue?.path ?? [];
      throw new UsageError(
        option === undefined ? 'Не сказано, що показати' : `Неправильне значення --${String(option)}`,
      );
    }
    const { screens, address } = await showOnScreen(
      { path, ...(port === undefined ? {} : { port: Number(port) }) },
      wanted.data,
    );
    if (screens > 0) console.log(`Показано на відкритих екранах: ${screens}`);
    else {
      console.log(`Відкритих екранів немає. Адреса: ${address}`);
      if (!values['no-open']) openBrowser(address);
    }
    return;
  }

  if (command === 'open') {
    const { base = 'main', head = 'HEAD', config, port, mode = 'review' } = values;
    if (mode !== 'review' && mode !== 'design') {
      throw new UsageError(`Режим має бути review або design: ${mode}`);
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

  if (command === 'claude') {
    console.log(formatSettings(path, values.base ?? 'main'));
    return;
  }
  if (command === 'mcp' || command === 'hook') {
    const { base = 'main', config } = values;
    const options = { path, base, ...(config === undefined ? {} : { config }) };
    if (command === 'mcp') {
      serveStdio(() => createMcpServer(options));
      return;
    }
    const reason = checkEdit(JSON.parse(readFileSync(0, 'utf8')), options);
    if (reason !== null) console.log(toHookOutput(reason));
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
      const comparison = design.compare(
        findPlan(design, values.plan),
        factsOf(project.reviews.opened(id)!),
      );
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
    const graph = scan(path, { preset: config.preset, entries: config.entries });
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
  // Claude Code would take 2 from a hook for a violation; 1 only shows the text to the person.
  process.exitCode = process.argv[2] === 'hook' ? 1 : 2;
}
