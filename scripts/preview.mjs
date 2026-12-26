// TEMPORARY: a plain page to check the scanner with. Stage 3 replaces it with the real interface.
// Usage: pnpm preview [path]. Writes out/<folder>.json and out/<folder>.html.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from '../packages/analyzer/dist/index.js';

const project = resolve(process.argv[2] ?? '../movie-app');
const out = fileURLToPath(new URL('../out/', import.meta.url));
const graph = scan(project);

const files = graph.nodes.filter((node) => node.kind === 'file');
const layers = graph.nodes.filter((node) => node.kind === 'layer');
const order = ['app', 'processes', 'pages', 'widgets', 'features', 'entities', 'shared'];
layers.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
const toFile = ({ path, loc }) => ({ path, loc });

const data = {
  name: graph.project.name,
  totals: {
    files: files.length,
    loc: files.reduce((sum, file) => sum + file.loc, 0),
    fileLinks: graph.edges.length,
    moduleLinks: graph.rollups.modules.length,
    unresolved: graph.unresolved.length,
    testFiles: graph.tests.files,
    testLoc: graph.tests.loc,
  },
  routes: graph.excluded
    .filter((item) => item.source === 'expo-router')
    .map((item) => ({ path: item.path, files: item.sourceFiles ?? 0 })),
  layers: layers.map((layer) => ({
    name: layer.name,
    modules: graph.nodes
      .filter((node) => node.parent === layer.id && node.kind !== 'file')
      .map((node) => ({
        id: node.id,
        name: node.name,
        path: node.path,
        loc: node.loc,
        tests: node.tests.files,
        files: files.filter((file) => file.path.startsWith(`${node.path}/`)).map(toFile),
      })),
  })),
  others: files
    .filter((file) => file.parent === null || layers.some((layer) => layer.id === file.parent))
    .map(toFile),
  links: graph.rollups.modules.map(({ from, to, imports, typeImports }) => ({
    from,
    to,
    imports,
    typeImports,
  })),
};

// `<` is the only character that could end the script element from inside a JSON string.
const json = JSON.stringify(data).replaceAll('<', '\\u003c');
const template = readFileSync(new URL('./preview.html', import.meta.url), 'utf8');
const name = basename(project);
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, `${name}.json`), `${JSON.stringify(graph, null, 2)}\n`);
writeFileSync(
  resolve(out, `${name}.html`),
  template.replace('__DATA__', () => json),
);
console.log(`Сторінку записано: ${resolve(out, `${name}.html`)}`);
