import { z } from 'zod';

/** Bump on every incompatible change of the graph JSON. */
export const GRAPH_VERSION = 5;

const count = z.int().nonnegative();
/** Path relative to the scanned root, with forward slashes. */
const relativePath = z.string().min(1);

const fileTotalsSchema = z.strictObject({ files: count, loc: count });

/** What a module or an element is for, in the words of the people who made it. */
export const descriptionSchema = z.strictObject({
  /** Plain text from a file of the project: show it as text, never as markup. */
  text: z.string().min(1),
  /** `nested` is the only README deeper inside; `draft` is typed in a design. */
  source: z.enum(['readme', 'nested', 'draft']),
  /** README the text comes from. */
  path: relativePath.optional(),
});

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
  /** Only modules have this field; null means that there is no README to take it from. */
  description: descriptionSchema.nullable().optional(),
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

/**
 * A direct child of a folder in the shared layer: `shared/ui/Poster` or `shared/lib/locale.ts`.
 * Such folders work like layers and elements like modules, so links to them are kept separately.
 */
export const elementSchema = z.strictObject({
  /** `element:src/shared/ui/Poster`. */
  id: z.string().min(1),
  /** Name of the folder, or of the file without its extension. */
  name: z.string().min(1),
  kind: z.enum(['folder', 'file']),
  /** The folder of the shared layer that holds it. */
  parent: z.string(),
  path: relativePath,
  loc: count,
  /** Ids of its files. */
  files: z.array(z.string()).min(1),
  description: descriptionSchema.nullable(),
});

export const elementLinkSchema = z.strictObject({
  /** A module, or an element when the link is inside of the shared layer. */
  from: z.string(),
  /** An element; a folder of the shared layer when it is unknown which element is used. */
  to: z.string(),
  /** Number of import statements. */
  imports: z.int().positive(),
  /** `*` is the whole namespace. Empty when nothing is named, as in `import './x'`. */
  names: z.array(z.strictObject({ name: z.string(), typeOnly: z.boolean() })),
  typeOnly: z.boolean(),
  /** Which files import it, by id. Empty for a link that is only planned. */
  files: z.array(z.strictObject({ id: z.string(), imports: z.int().positive() })),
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

export const entrySchema = z.strictObject({
  /** `layer` is the top one of the preset; `entries` comes from architecture.yaml. */
  source: z.enum(['layer', 'expo-router', 'package.json', 'index.html', 'entries']),
  path: relativePath,
});

/** Why a link may be no real use, or why it is unknown what it leads to. */
export const doubtSchema = z.enum([
  /** A whole folder is imported at once: `import * as ui`, `require('./ui')`, `import './ui'`. */
  'whole-folder',
  /** The name comes through `export *`, and no file has it. */
  'lost-name',
  /** `import(\`./locales/${name}\`)` may load any file of the folder. */
  'pattern',
  /** An index file that is in use loads it, and it does something right away. */
  'runs-on-load',
  /** Used by a file outside of all layers, such as a script or the config of a tool. */
  'outside',
]);

/** Everything about who uses what that rules must not see. Only the search for dead ends reads it. */
export const usageSchema = z.strictObject({
  entries: z.array(entrySchema),
  /** Files that the application starts with, by id. They may be outside of the graph. */
  starts: z.array(z.string()),
  /** Files outside of the layers that use something, by id; many are not in the graph either. */
  outside: z.array(z.strictObject({ id: z.string(), kind: z.enum(['code', 'test']) })),
  /** Links that neither the edges nor the element links have. */
  links: z.array(
    z.strictObject({
      from: z.string(),
      to: z.string(),
      typeOnly: z.boolean(),
      doubt: doubtSchema.nullable(),
    }),
  ),
  untraced: z.array(z.strictObject({ path: z.string(), line: z.int().positive(), text: z.string() })),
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
  /** Empty when the preset has no shared layer. Rules and roll-ups do not use the next two. */
  elements: z.array(elementSchema),
  elementLinks: z.array(elementLinkSchema),
  usage: usageSchema,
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
export type Description = z.infer<typeof descriptionSchema>;
export type SharedElement = z.infer<typeof elementSchema>;
export type ElementLink = z.infer<typeof elementLinkSchema>;
export type External = z.infer<typeof externalSchema>;
export type UnresolvedImport = z.infer<typeof unresolvedSchema>;
export type SkippedImport = z.infer<typeof skippedImportSchema>;
export type Exclusion = z.infer<typeof exclusionSchema>;
export type Entry = z.infer<typeof entrySchema>;
export type Doubt = z.infer<typeof doubtSchema>;
export type Usage = z.infer<typeof usageSchema>;
export type Graph = z.infer<typeof graphSchema>;

export const elementId = (path: string): string => `element:${path}`;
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
  const elements = new Set(graph.elements.map((element) => element.id));
  for (const { id, parent, files } of graph.elements) {
    if (!nodes.has(parent) || files.some((file) => !nodes.has(file))) {
      problems.push(`bad element: ${id}`);
    }
  }
  for (const { from, to } of graph.elementLinks) {
    if ([from, to].some((end) => !elements.has(end) && !nodes.has(end))) {
      problems.push(`element link to a missing node: ${from} -> ${to}`);
    }
  }

  if (problems.length > 0) throw new Error(`Invalid graph:\n${problems.join('\n')}`);
  return graph;
}
