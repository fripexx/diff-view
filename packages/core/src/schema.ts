import { z } from 'zod';

/** Bump on every incompatible change of the graph JSON. */
export const GRAPH_VERSION = 2;

const count = z.int().nonnegative();
/** Path relative to the scanned root, with forward slashes. */
const relativePath = z.string().min(1);

const fileTotalsSchema = z.strictObject({ files: count, loc: count });

const nodeBase = {
  /** Derived from the kind and the path: `slice:src/features/share`. */
  id: z.string().min(1),
  name: z.string().min(1),
  parent: z.string().nullable(),
  path: relativePath,
  /** Non-blank lines, comments included. For containers: the sum over their files. */
  loc: count,
  /** Reserved for rename tracking: the id this node had before it was moved. */
  movedFrom: z.string().optional(),
};

export const platformSchema = z.enum(['ios', 'android', 'native', 'web']);

export const fileNodeSchema = z.strictObject({
  ...nodeBase,
  kind: z.literal('file'),
  /** Hash of the content with normalised line ends: finds edits that keep the line count. */
  hash: z.string().min(1),
  /** Set for platform files such as `Player.web.tsx`. */
  platform: platformSchema.optional(),
  /** Id of the file that imports of this module point to; this one replaces it on `platform`. */
  variantOf: z.string().optional(),
});

export const containerNodeSchema = z.strictObject({
  ...nodeBase,
  kind: z.enum(['layer', 'slice', 'segment']),
  /** Files at any depth, tests not included. */
  files: count,
  /** Imports between two files of this container. */
  internalImports: count,
  tests: fileTotalsSchema,
});

export const nodeSchema = z.discriminatedUnion('kind', [fileNodeSchema, containerNodeSchema]);

export const edgeSchema = z.strictObject({
  from: z.string(),
  to: z.string(),
  /** Number of import statements (re-exports, `import()` and `require` included). */
  imports: z.int().positive(),
  /** How many of `imports` are erased by TypeScript. */
  typeImports: count,
  /** How many of `imports` are `import()` calls. */
  dynamicImports: count,
  typeOnly: z.boolean(),
  loading: z.enum(['static', 'dynamic', 'mixed']),
});

export const externalSchema = z.strictObject({
  name: z.string().min(1),
  kind: z.enum(['package', 'builtin', 'virtual']),
  /** Whether a package.json between the importing files and the root lists it. */
  declared: z.boolean(),
  imports: z.int().positive(),
  typeOnly: z.boolean(),
  importedBy: z.array(z.string()),
});

const importSite = {
  from: z.string(),
  specifier: z.string(),
  line: z.int().positive(),
};

export const unresolvedSchema = z.strictObject({
  ...importSite,
  reason: z.enum(['not-found', 'not-literal']),
});

/** An import that was resolved, but to something that is not a node of the graph. */
export const skippedImportSchema = z.strictObject({
  ...importSite,
  target: z.string(),
  reason: z.enum(['asset', 'excluded', 'test', 'outside-root']),
});

export const exclusionSchema = z.strictObject({
  path: relativePath,
  type: z.enum(['directory', 'file']),
  source: z.enum(['default', 'expo-router', 'gitignore', 'archviewignore']),
  pattern: z.string(),
  /** Source files inside; counted only for `expo-router` and `archviewignore`. */
  sourceFiles: count.optional(),
});

export const graphSchema = z.strictObject({
  version: z.literal(GRAPH_VERSION),
  project: z.strictObject({
    name: z.string().min(1),
    preset: z.string(),
    /** Folder that holds the layers, or null when none was recognised. */
    sourceRoot: z.string().nullable(),
  }),
  nodes: z.array(nodeSchema),
  /** File to file. Everything in `rollups` is derived from these. */
  edges: z.array(edgeSchema),
  rollups: z.strictObject({
    /** Between slices; in a layer without slices, between its segments. */
    modules: z.array(edgeSchema),
    layers: z.array(edgeSchema),
  }),
  externals: z.array(externalSchema),
  unresolved: z.array(unresolvedSchema),
  skippedImports: z.array(skippedImportSchema),
  excluded: z.array(exclusionSchema),
  /** Test files are not nodes and their imports are not edges; they are only counted. */
  tests: z.strictObject({ files: count, loc: count, paths: z.array(relativePath) }),
  warnings: z.array(z.strictObject({ path: z.string(), message: z.string() })),
});

export type Platform = z.infer<typeof platformSchema>;
export type FileNode = z.infer<typeof fileNodeSchema>;
export type ContainerNode = z.infer<typeof containerNodeSchema>;
export type GraphNode = z.infer<typeof nodeSchema>;
export type NodeKind = GraphNode['kind'];
export type Edge = z.infer<typeof edgeSchema>;
export type External = z.infer<typeof externalSchema>;
export type UnresolvedImport = z.infer<typeof unresolvedSchema>;
export type SkippedImport = z.infer<typeof skippedImportSchema>;
export type Exclusion = z.infer<typeof exclusionSchema>;
export type Graph = z.infer<typeof graphSchema>;

export const nodeId = (kind: NodeKind, path: string): string => `${kind}:${path}`;

/** Validates the shape and the references between nodes and edges. Throws on a broken graph. */
export function parseGraph(value: unknown): Graph {
  const graph = graphSchema.parse(value);
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const problems: string[] = [];

  if (nodes.size !== graph.nodes.length) problems.push('duplicate node ids');
  for (const node of graph.nodes) {
    if (node.id !== nodeId(node.kind, node.path)) {
      problems.push(`id does not match path: ${node.id}`);
    }
    if (node.parent !== null) {
      const parent = nodes.get(node.parent);
      if (!parent || parent.kind === 'file') {
        problems.push(`bad parent of ${node.id}: ${node.parent}`);
      }
    }
    if (node.kind === 'file' && node.variantOf !== undefined && !nodes.has(node.variantOf)) {
      problems.push(`bad variantOf in ${node.id}: ${node.variantOf}`);
    }
  }
  for (const edge of [...graph.edges, ...graph.rollups.modules, ...graph.rollups.layers]) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) {
      problems.push(`edge to a missing node: ${edge.from} -> ${edge.to}`);
    }
  }

  if (problems.length > 0) throw new Error(`Invalid graph:\n${problems.join('\n')}`);
  return graph;
}
