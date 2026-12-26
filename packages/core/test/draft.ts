import { buildGraph, nodeId, type FileNode, type Graph, type GraphInput } from '../src/index.js';

type FileSpec = string | { content?: string; imports: string[] };

const lastPart = (path: string): string => path.split('/').at(-1) ?? path;

/**
 * A small graph from paths `layer/slice/segment/file`; a string is the content of a file.
 * Imports are paths, `type:` marks type-only ones.
 */
export function graphOf(files: Record<string, FileSpec>): Graph {
  const kinds = ['layer', 'slice', 'segment'] as const;
  const containers = new Map<string, GraphInput['containers'][number]>();
  const nodes: FileNode[] = [];
  const imports: GraphInput['imports'] = [];
  for (const [path, spec] of Object.entries(files)) {
    const { content = '', imports: targets } =
      typeof spec === 'string' ? { content: spec, imports: [] } : spec;
    const folders = path.split('/').slice(0, -1);
    let parent: string | null = null;
    for (const [index, kind] of kinds.slice(0, folders.length).entries()) {
      const folder = folders.slice(0, index + 1).join('/');
      const id = nodeId(kind, folder);
      containers.set(id, { id, kind, name: lastPart(folder), parent, path: folder });
      parent = id;
    }
    const id = nodeId('file', path);
    const hash = `hash of ${content}`;
    nodes.push({ id, kind: 'file', name: lastPart(path), parent, path, loc: 1, hash });
    for (const target of targets) {
      const to = nodeId('file', target.replace(/^type:/, ''));
      imports.push({ from: id, to, typeOnly: target.startsWith('type:'), dynamic: false });
    }
  }
  return buildGraph({
    project: { name: 'demo', preset: 'none', sourceRoot: '.' },
    containers: [...containers.values()],
    files: nodes,
    imports,
    tests: [],
    externals: [],
    unresolved: [],
    skippedImports: [],
    excluded: [],
    warnings: [],
  });
}
