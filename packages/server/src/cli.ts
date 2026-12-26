import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { scan } from '@archview/analyzer';
import { formatSummary } from './summary.js';

const USAGE = `Використання: archview scan <шлях> [--out <файл>]

  <шлях>         папка проєкту; інструмент її лише читає
  --out <файл>   записати граф у JSON
  --help         ця довідка`;

class UsageError extends Error {}

function readArguments(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: { out: { type: 'string', short: 'o' }, help: { type: 'boolean', short: 'h' } },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

function run(args: string[]): void {
  const { values, positionals } = readArguments(args);
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const [command, path, ...rest] = positionals;
  if (command === undefined) throw new UsageError('Не вказано команду');
  if (command !== 'scan') throw new UsageError(`Невідома команда: ${command}`);
  if (path === undefined) throw new UsageError('Не вказано шлях до проєкту');
  if (rest.length > 0) throw new UsageError(`Зайві аргументи: ${rest.join(' ')}`);
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new UsageError(`Папку не знайдено: ${resolve(path)}`);
  }

  const started = performance.now();
  const graph = scan(path);
  const elapsed = performance.now() - started;

  console.log(formatSummary(graph));
  console.log(`\nЧас сканування: ${Math.round(elapsed)} мс`);
  if (values.out !== undefined) {
    const out = resolve(values.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(graph, null, 2)}\n`);
    console.log(`Граф записано: ${out}`);
  }
}

try {
  run(process.argv.slice(2));
} catch (error) {
  const usage = error instanceof UsageError;
  console.error(`Помилка: ${(error as Error).message}${usage ? `\n\n${USAGE}` : ''}`);
  process.exitCode = usage ? 2 : 1;
}
