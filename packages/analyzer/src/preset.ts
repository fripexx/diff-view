/** Everything the analyzer knows about an architecture style, as plain data. */
export interface ArchitecturePreset {
  name: string;
  /** Folders that may hold the layers; the one with the most layers wins, ties go to the first. */
  sourceRoots: string[];
  /** From the top layer to the bottom one. */
  layers: { name: string; sliced: boolean }[];
}

export const fsdPreset: ArchitecturePreset = {
  name: 'fsd',
  sourceRoots: ['src', '.'],
  layers: [
    { name: 'app', sliced: false },
    { name: 'processes', sliced: true },
    { name: 'pages', sliced: true },
    { name: 'widgets', sliced: true },
    { name: 'features', sliced: true },
    { name: 'entities', sliced: true },
    { name: 'shared', sliced: false },
  ],
};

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
