import type { ContainerNode, Edge, Exclusion, Graph, SkippedImport } from '@archview/core';

const number = (value: number): string => String(value).replace(/\B(?=(\d{3})+$)/g, ' ');

/** Ukrainian plural: 1 файл, 2 файли, 5 файлів. */
export function plural(value: number, one: string, few: string, many: string): string {
  const tens = value % 100;
  const units = value % 10;
  const teen = tens >= 11 && tens <= 14;
  const word = teen ? many : units === 1 ? one : units >= 2 && units <= 4 ? few : many;
  return `${number(value)} ${word}`;
}

const inFiles = (value: number): string => plural(value, 'файл', 'файли', 'файлів');
const inLines = (value: number): string => plural(value, 'рядок', 'рядки', 'рядків');

const SOURCES: Record<Exclusion['source'], string> = {
  default: 'типово',
  'expo-router': 'маршрути Expo Router',
  gitignore: '.gitignore',
  archviewignore: '.archviewignore',
};

export interface Degree {
  id: string;
  /** Modules that import this one. */
  incoming: number;
  /** Modules this one imports. */
  outgoing: number;
  /** Import statements in both directions. */
  imports: number;
}

/** Modules by the number of links to other modules. */
export function mostConnected(edges: Edge[], limit: number): Degree[] {
  const degrees = new Map<string, Degree>();
  const at = (id: string): Degree => {
    const degree = degrees.get(id) ?? { id, incoming: 0, outgoing: 0, imports: 0 };
    degrees.set(id, degree);
    return degree;
  };
  for (const edge of edges) {
    const from = at(edge.from);
    const to = at(edge.to);
    from.outgoing += 1;
    from.imports += edge.imports;
    to.incoming += 1;
    to.imports += edge.imports;
  }
  return [...degrees.values()]
    .sort(
      (a, b) => b.incoming + b.outgoing - a.incoming - a.outgoing || b.imports - a.imports,
    )
    .slice(0, limit);
}

export function formatSummary(graph: Graph): string {
  const { name, sourceRoot } = graph.project;
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const pathOf = (id: string): string => nodes.get(id)?.path ?? id;
  const files = graph.nodes.filter((node) => node.kind === 'file');
  const layers = graph.nodes.filter((node): node is ContainerNode => node.kind === 'layer');
  const loc = files.reduce((sum, file) => sum + file.loc, 0);

  const lines = [
    `Проєкт: ${name}`,
    `Код: ${inFiles(files.length)}, ${inLines(loc)}`,
    `Тести (рахуються окремо, у граф не входять): ${inFiles(graph.tests.files)}, ${inLines(graph.tests.loc)}`,
    '',
    sourceRoot === null ? 'Шари: не знайдено' : `Шари (папка ${sourceRoot}):`,
  ];
  for (const layer of layers) {
    const children = graph.nodes.filter((node) => node.parent === layer.id);
    const slices = children.filter((node) => node.kind === 'slice').length;
    const segments = children.filter((node) => node.kind === 'segment').length;
    const parts = [
      ...(slices > 0 ? [plural(slices, 'слайс', 'слайси', 'слайсів')] : []),
      ...(segments > 0 ? [plural(segments, 'сегмент', 'сегменти', 'сегментів')] : []),
      inFiles(layer.files),
      inLines(layer.loc),
      `тестів: ${number(layer.tests.files)}`,
    ];
    lines.push(`  ${layer.name.padEnd(10)} ${parts.join(', ')}`);
  }
  const outside = files.filter((file) => file.parent === null).length;
  if (outside > 0) lines.push(`  поза шарами: ${inFiles(outside)}`);

  lines.push(
    '',
    `Зв'язки: ${number(graph.edges.length)} між файлами, ` +
      `${number(graph.rollups.modules.length)} між модулями, ` +
      `${number(graph.rollups.layers.length)} між шарами`,
    `Зовнішні залежності: ${number(graph.externals.length)}`,
  );
  const undeclared = graph.externals.filter((external) => !external.declared);
  if (undeclared.length > 0) {
    lines.push(`  немає в package.json: ${undeclared.map((external) => external.name).join(', ')}`);
  }

  const connected = mostConnected(graph.rollups.modules, 5);
  if (connected.length > 0) lines.push('', "Найбільш пов'язані модулі:");
  for (const { id, incoming, outgoing, imports } of connected) {
    lines.push(
      `  ${pathOf(id)}: використовують ${incoming}, використовує ${outgoing}, імпортів ${imports}`,
    );
  }

  lines.push('', graph.excluded.length > 0 ? 'Виключено:' : 'Виключено: нічого');
  for (const { path, type, source, sourceFiles } of graph.excluded) {
    const inside = sourceFiles === undefined ? '' : `, ${inFiles(sourceFiles)}`;
    lines.push(`  ${path}${type === 'directory' ? '/' : ''} (${SOURCES[source]}${inside})`);
  }

  if (graph.skippedImports.length > 0) {
    const count = (reason: SkippedImport['reason']): number =>
      graph.skippedImports.filter((item) => item.reason === reason).length;
    lines.push(
      '',
      `Імпорти, що ведуть не до вузлів графа: ресурси ${count('asset')}, ` +
        `виключені файли ${count('excluded')}, тести ${count('test')}, ` +
        `поза папкою ${count('outside-root')}`,
    );
  }

  lines.push('', `Нерозв'язані імпорти: ${number(graph.unresolved.length)}`);
  for (const { from, specifier, line, reason } of graph.unresolved) {
    const why = reason === 'not-literal' ? 'шлях обчислюється під час роботи' : 'файл не знайдено';
    lines.push(`  ${pathOf(from)}:${line} ${specifier} (${why})`);
  }
  if (graph.warnings.length > 0) lines.push('', `Попередження: ${number(graph.warnings.length)}`);
  for (const { path, message } of graph.warnings) lines.push(`  ${path}: ${message}`);
  return lines.join('\n');
}
