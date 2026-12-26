import type { CrossImports, Rule } from '@archview/core';

/** Everything the analyzer knows about an architecture style, as plain data. */
export interface ArchitecturePreset {
  name: string;
  /** Folders that may hold the layers; the one with the most layers wins, ties go to the first. */
  sourceRoots: string[];
  /** From the top layer to the bottom one. */
  layers: { name: string; sliced: boolean }[];
  rules: Rule[];
}

const fsdLayers = [
  { name: 'app', sliced: false },
  { name: 'processes', sliced: true },
  { name: 'pages', sliced: true },
  { name: 'widgets', sliced: true },
  { name: 'features', sliced: true },
  { name: 'entities', sliced: true },
  { name: 'shared', sliced: false },
];
const fsdSliced = fsdLayers.filter((layer) => layer.sliced).map((layer) => layer.name);
const fsdCrossImports: CrossImports = { folder: '@x', layers: ['entities'] };

/**
 * https://feature-sliced.design/docs/reference/layers and .../public-api.
 * The documentation makes no exemption for type-only imports, so there is none here. It does not
 * mention cycles; those are only warnings.
 */
export const fsdPreset: ArchitecturePreset = {
  name: 'fsd',
  sourceRoots: ['src', '.'],
  layers: fsdLayers,
  rules: [
    {
      id: 'layer-direction',
      type: 'layer-access',
      title: 'Шар імпортує лише нижчі шари',
      severity: 'error',
      allow: Object.fromEntries(
        fsdLayers.map(({ name }, index) => [
          name,
          fsdLayers.slice(index + 1).map((layer) => layer.name),
        ]),
      ),
    },
    {
      id: 'slice-isolation',
      type: 'isolated-modules',
      title: 'Слайси одного шару не імпортують один одного',
      severity: 'error',
      layers: fsdSliced,
      crossImports: fsdCrossImports,
    },
    {
      id: 'public-api',
      type: 'public-api',
      title: 'Слайс імпортують лише через його index',
      severity: 'error',
      layers: fsdSliced,
      entry: 'index',
      depth: 'root',
      crossImports: fsdCrossImports,
    },
    {
      // Any depth: for shared/ui and shared/lib the documentation advises an index per component.
      id: 'shared-public-api',
      type: 'public-api',
      title: 'Сегмент shared імпортують лише через index',
      severity: 'warn',
      layers: ['shared'],
      entry: 'index',
      depth: 'any',
    },
    {
      id: 'slice-cycles',
      type: 'module-cycles',
      title: 'Немає циклів між слайсами',
      severity: 'warn',
      layers: fsdSliced,
    },
    {
      // A cycle made of types alone does not exist at run time.
      id: 'file-cycles',
      type: 'file-cycles',
      title: 'Немає циклів між файлами',
      severity: 'warn',
      ignoreTypeOnly: true,
    },
  ],
};

/** Presets that architecture.yaml can name. */
export const presets: ReadonlyMap<string, ArchitecturePreset> = new Map([
  [fsdPreset.name, fsdPreset],
]);

export interface Container {
  kind: 'layer' | 'slice' | 'segment';
  name: string;
  path: string;
}

function partsInRoot(root: string, path: string): string[] | null {
  if (root === '.') return path.split('/');
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1).split('/') : null;
}

export function findSourceRoot(preset: ArchitecturePreset, paths: string[]): string | null {
  const layers = new Set(preset.layers.map((layer) => layer.name));
  let best: string | null = null;
  let bestCount = 0;
  for (const root of preset.sourceRoots) {
    const found = new Set<string>();
    for (const path of paths) {
      const [folder, ...rest] = partsInRoot(root, path) ?? [];
      if (folder !== undefined && rest.length > 0 && layers.has(folder)) found.add(folder);
    }
    if (found.size > bestCount) {
      best = root;
      bestCount = found.size;
    }
  }
  return best;
}

/** Containers of a file, outermost first. Empty when the file is outside of all layers. */
export function containersOf(
  preset: ArchitecturePreset,
  sourceRoot: string | null,
  path: string,
): Container[] {
  if (sourceRoot === null) return [];
  const folders = partsInRoot(sourceRoot, path)?.slice(0, -1) ?? [];
  const layer = preset.layers.find((candidate) => candidate.name === folders[0]);
  if (!layer) return [];

  const kinds: Container['kind'][] = layer.sliced
    ? ['layer', 'slice', 'segment']
    : ['layer', 'segment'];
  const prefix = sourceRoot === '.' ? '' : `${sourceRoot}/`;
  return folders.slice(0, kinds.length).map((name, index) => ({
    kind: kinds[index]!,
    name,
    path: prefix + folders.slice(0, index + 1).join('/'),
  }));
}
