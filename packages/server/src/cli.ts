import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CONFIG_FILE, loadConfig, presets, review, scan } from '@archview/analyzer';
import { checkGraph } from '@archview/core';
import { countActive, formatCheck } from './check-summary.js';
import { openBrowser, startServer } from './http/serve.js';
import { formatReview } from './review-summary.js';
import { formatSummary } from './summary.js';

const USAGE = `Використання:
  archview scan <шлях> [--out <файл>]
  archview check <шлях> [--config <файл>] [--out <файл>]
  archview diff <шлях> [--base <гілка>] [--head <гілка>] [--config <файл>] [--out <файл>]
  archview open <шлях> [--base <гілка>] [--head <гілка>] [--config <файл>] [--port <номер>] [--no-open]

  scan    граф архітектури
  check   правила архітектури; код виходу 1, якщо є помилки
  diff    що змінилося в head відносно спільного предка з base
  open    екран ревʼю в браузері, доступний лише з цього компʼютера; зупинити: Ctrl+C

  <шлях>            папка проєкту; інструмент її лише читає
  --base <гілка>    гілка або коміт, типово main
  --head <гілка>    гілка або коміт, типово поточний коміт
  --config <файл>   інший файл замість ${CONFIG_FILE} у проєкті
  --out <файл>      записати результат у JSON
  --port <номер>    порт екрана, типово 4400 або вільний
  --no-open         не відкривати браузер, лише показати адресу
  --help            ця довідка`;

/** Options that each command understands besides --help. */
const COMMANDS: Record<string, readonly string[]> = {
  scan: ['out'],
  check: ['config', 'out'],
  diff: ['base', 'head', 'config', 'out'],
  open: ['base', 'head', 'config', 'port', 'no-open'],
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
        'no-open': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

function save(file: string | undefined, value: unknown): void {
  if (file === undefined) return;
  const out = resolve(file);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(value, null, 2)}\n`);
  console.log(`Записано: ${out}`);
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
    const { base = 'main', head = 'HEAD', config, port } = values;
    if (port !== undefined && !/^\d{1,5}$/.test(port)) {
      throw new UsageError(`Порт має бути числом: ${port}`);
    }
    const server = await startServer(
      { path, base, head, ...(config === undefined ? {} : { config }) },
      port === undefined ? undefined : Number(port),
    );
    console.log(`Екран: ${server.url}\nЗупинити: Ctrl+C`);
    if (!values['no-open']) openBrowser(server.url);
    return;
  }

  const started = performance.now();
  const finish = (summary: string, result: unknown): void => {
    const elapsed = performance.now() - started;
    console.log(`${summary}\n\nЧас: ${Math.round(elapsed)} мс`);
    save(values.out, result);
  };

  if (command === 'scan') {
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
    const result = review(path, {
      ...(base === undefined ? {} : { base }),
      ...(head === undefined ? {} : { head }),
      ...(config === undefined ? {} : { config }),
    });
    const rules = presets.get(result.diff.head.project.preset)?.rules ?? [];
    finish(formatReview(result, rules), result);
  }
}

try {
  await run(process.argv.slice(2));
} catch (error) {
  const usage = error instanceof UsageError;
  console.error(`Помилка: ${(error as Error).message}${usage ? `\n\n${USAGE}` : ''}`);
  process.exitCode = 2;
}
