import type {
  SceneBlock,
  SceneFloor,
  SceneLink,
  SceneModel,
  Status,
} from '@/shared/scene';
import { plural } from '@/shared/lib';
import { linkId, type Project, type ProjectFile, type ProjectLink, type ProjectModule } from './project';

/** Scales of the mockup. Files are smaller than modules, so their scale is bigger. */
const LINES_PER_UNIT = { module: 170, file: 75 };
/** A module with more folders than this gets one floor for all its files. */
export const MAX_FOLDER_FLOORS = 6;

export interface Level {
  scene: SceneModel;
  /** Links between files or modules that a link of the scene stands for. */
  sources: ReadonlyMap<string, string[]>;
  /** For the ghost of a moved block: the block itself. */
  ghosts: ReadonlyMap<string, string>;
}

export const inModules = (count: number): string => plural(count, 'модуль', 'модулі', 'модулів');
export const inFiles = (count: number): string => plural(count, 'файл', 'файли', 'файлів');

/** Nominal sizes of what has no code yet, so that a planned block can be seen. */
const PLANNED_PARTS: Record<string, Record<string, number>> = {
  pages: { ui: 180, model: 80 },
  widgets: { ui: 180, model: 80 },
  features: { ui: 110, model: 110, api: 60 },
  entities: { model: 130, api: 80 },
};

function plannedSlabs({ id, layer, status }: ProjectModule): SceneBlock['slabs'] {
  const parts = PLANNED_PARTS[layer.split(/[:/]/).at(-1) ?? ''] ?? { code: 160 };
  return Object.entries(parts).map(([name, lines]) => ({
    id: `planned:${id}/${name}`,
    before: status === 'added' ? 0 : lines,
    after: status === 'removed' ? 0 : lines,
    status,
  }));
}

const moduleBlock = (
  module: ProjectModule,
  floor: string,
  label = module.name,
): SceneBlock => ({
  ...{ id: module.id, label, floor },
  slabs:
    module.before + module.after === 0
      ? plannedSlabs(module)
      : module.parts.map(({ id, before, after, status }) => ({ id, before, after, status })),
  status: module.status,
  movedFrom: null,
  ghost: false,
  action: 'enter',
});

const sceneLink = (link: ProjectLink): SceneLink => ({
  ...{ id: link.id, from: link.from, to: link.to, status: link.status },
  imports: Math.max(link.before, link.after),
  bad: link.problems.length > 0,
  move: false,
});

/** The whole application: floors are layers, blocks are modules. */
export function applicationLevel(project: Project, { canAdd = false } = {}): Level {
  const floors = project.layers.map((layer): SceneFloor => ({
    id: layer.id,
    label: layer.name,
    note: inModules(layer.modules.filter((module) => module.status !== 'removed').length),
    core: layer.isCore,
    detached: false,
    canEnter: !layer.isCore,
    canAdd: canAdd && !layer.isCore,
  }));
  const blocks: SceneBlock[] = [];
  const links = project.moduleLinks.map(sceneLink);
  const ghosts = new Map<string, string>();
  for (const layer of project.layers) {
    for (const module of layer.modules) {
      const block = moduleBlock(module, layer.id);
      blocks.push(block);
      if (!module.movedFrom) continue;
      // The old place keeps an outline, and a dashed line leads to the new one.
      const id = `ghost:${module.movedFrom.short}`;
      if (!floors.some((floor) => floor.id === module.movedFrom?.layer)) continue;
      block.movedFrom = id;
      ghosts.set(id, module.id);
      blocks.push({
        ...{ id, label: module.movedFrom.short.split('/').at(-1) ?? '', ghost: true },
        floor: module.movedFrom.layer,
        slabs: block.slabs.map((slab) => ({
          ...{ id: `ghost:${slab.id}`, before: slab.before, after: 0, status: 'removed' as Status },
        })),
        status: 'moved',
        movedFrom: null,
        action: null,
      });
      links.push({
        ...{ id: linkId(id, module.id), from: id, to: module.id, imports: 1 },
        ...{ status: null, bad: false, move: true },
      });
    }
  }
  return {
    scene: { floors, blocks, links, showAllLinks: false, linesPerUnit: LINES_PER_UNIT.module },
    sources: new Map(project.moduleLinks.map((link) => [link.id, [link.id]])),
    ghosts,
  };
}

const fileBlock = (file: ProjectFile, floor: string): SceneBlock => ({
  ...{ id: file.id, floor, label: file.name, status: file.status },
  slabs: [
    {
      ...{ id: file.id, before: file.before, after: file.after },
      status: file.status === 'moved' ? (file.contentChanged ? 'changed' : null) : file.status,
    },
  ],
  movedFrom: null,
  ghost: false,
  action: 'open',
});

/** Inside a module: floors are its folders, blocks are files, and its neighbours stand apart. */
export function moduleLevel(project: Project, moduleId: string): Level {
  const module = project.modules.get(moduleId);
  const own = [...project.files.values()].filter((file) => file.module === moduleId);
  const folderOf = (file: ProjectFile): string =>
    file.inner.includes('/') ? (file.inner.split('/')[0] ?? '') : '';
  const isTooDeep = new Set(own.map(folderOf)).size > MAX_FOLDER_FLOORS;

  const floors: SceneFloor[] = [];
  const blocks: SceneBlock[] = [];
  const addFloor = (label: string, count: string, options: Partial<SceneFloor> = {}): string => {
    const id = `floor:${floors.length}`;
    floors.push({
      ...{ id, label, note: count, core: false, detached: false },
      ...{ canEnter: false, canAdd: false, ...options },
    });
    return id;
  };

  const links = new Map<string, SceneLink>();
  const sources = new Map<string, string[]>();
  const neighbours = new Set<string>();
  for (const link of project.fileLinks) {
    const from = project.files.get(link.from);
    const to = project.files.get(link.to);
    const isFrom = from?.module === moduleId;
    const isTo = to?.module === moduleId;
    if (!isFrom && !isTo) continue;
    const start = isFrom ? link.from : (from?.module ?? null);
    const end = isTo ? link.to : (to?.module ?? null);
    if (start === null || end === null) continue;
    if (!isFrom) neighbours.add(start);
    if (!isTo) neighbours.add(end);
    const id = linkId(start, end);
    const known = links.get(id);
    const next = sceneLink({ ...link, id, from: start, to: end });
    links.set(id, {
      ...next,
      imports: next.imports + (known?.imports ?? 0),
      status: known && known.status !== next.status ? null : next.status,
      bad: next.bad || known?.bad === true,
    });
    sources.set(id, [...(sources.get(id) ?? []), link.id]);
  }

  const rank = (id: string): number =>
    project.layers.findIndex((layer) => layer.id === project.modules.get(id)?.layer);
  const around = [...neighbours].flatMap((id) => project.modules.get(id) ?? []);
  const addNeighbours = (label: string, items: ProjectModule[]): void => {
    if (items.length === 0) return;
    const floor = addFloor(label, inModules(items.length), { detached: true });
    for (const item of items) blocks.push(moduleBlock(item, floor, item.short));
  };

  addNeighbours('Вищі шари', around.filter(({ id }) => rank(id) < rank(moduleId)));
  const loose = own.filter((file) => folderOf(file) === '');
  if (isTooDeep) {
    const floor = addFloor(module?.name ?? '', inFiles(own.length));
    for (const file of own) blocks.push(fileBlock(file, floor));
  } else {
    if (loose.length > 0) {
      const isOnly = loose.length === 1 && loose.length < own.length;
      const floor = addFloor(isOnly ? 'index' : 'файли', inFiles(loose.length), { core: isOnly });
      for (const file of loose) blocks.push(fileBlock(file, floor));
    }
    const folders = [...new Set(own.map(folderOf))].filter(Boolean);
    const order = module?.parts.map((part) => part.name) ?? [];
    folders.sort((a, b) => order.indexOf(a) - order.indexOf(b) || (a < b ? -1 : 1));
    for (const folder of folders) {
      const files = own.filter((file) => folderOf(file) === folder);
      const floor = addFloor(folder, inFiles(files.length));
      for (const file of files) blocks.push(fileBlock(file, floor));
    }
  }
  addNeighbours('Цей шар і нижчі', around.filter(({ id }) => rank(id) >= rank(moduleId)));

  return {
    scene: {
      ...{ floors, blocks, links: [...links.values()] },
      ...{ showAllLinks: true, linesPerUnit: LINES_PER_UNIT.file },
    },
    sources,
    ghosts: new Map(),
  };
}
