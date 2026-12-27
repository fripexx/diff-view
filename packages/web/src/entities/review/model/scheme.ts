import { inLines, pluralWord, signed } from '@/shared/lib';
import type { SchemeColumn, SchemeItem, SchemeLink, SchemeModel, SchemeText } from '@/shared/scheme';
import { inFiles, inModules, MAX_FOLDER_FLOORS, type Level } from './levels';
import { describeDead, describeDeadLinks } from './deadEnds';
import type { IconName } from '@/shared/ui';
import {
  linkId,
  usersOf,
  type ProjectFile,
  type ElementLink,
  type Project,
  type ProjectElement,
  type ProjectLink,
  type ProjectModule,
} from './project';

export interface SchemeLevel extends Pick<Level, 'sources' | 'ghosts'> {
  scheme: SchemeModel;
}

const SOURCES = { readme: 'README.md', nested: 'README всередині', draft: 'Опис із чернетки' };

const LAYER_ICONS: Record<string, IconName> = {
  app: 'browser',
  pages: 'file',
  widgets: 'stack',
  features: 'play',
  entities: 'package',
  shared: 'gear',
};
const SHARED_ICONS: Record<string, IconName> = {
  ui: 'paintbrush',
  theme: 'paintbrush',
  api: 'code',
  i18n: 'globe',
};
/** Colours of layers; layers of other presets take them by their place. */
const COLORS = ['app', 'pages', 'widgets', 'features', 'entities', 'shared'];

const colorOf = (layer: string, index: number): string =>
  COLORS.includes(layer) ? layer : (COLORS[index % COLORS.length] ?? 'shared');

/** The description of a module, or what its code tells when there is none. */
function describe(project: Project, module: ProjectModule, elements: ProjectElement[]): SchemeText {
  const { description } = module;
  if (description) {
    return { text: description.text, isGuess: false, source: SOURCES[description.source] };
  }
  if (module.status === 'removed') {
    return { text: 'Гілка прибрала цей модуль.', isGuess: true, source: '' };
  }
  const isShared = elements.length > 0;
  const names = (isShared ? elements : module.parts).map(({ name }) => name).join(', ');
  const users = project.moduleLinks.filter(
    (link) => link.to === module.id && link.status !== 'removed',
  ).length;
  const used =
    users === 0
      ? 'Поки ніхто не використовує.'
      : `${pluralWord(users, 'Використовує', 'Використовують', 'Використовують')} ${inModules(users)}.`;
  const hasCode = module.before + module.after > 0;
  const parts = hasCode ? `${isShared ? 'Елементи' : 'Частини'}: ${names}. ` : 'Коду ще немає. ';
  return {
    text: `${parts}${used}`,
    isGuess: true,
    source: description === null ? 'README немає' : '',
  };
}

function toLink(link: ProjectLink | ElementLink, project: Project, quiet: boolean): SchemeLink {
  return {
    ...{ id: link.id, from: link.from, to: link.to, status: link.status, quiet },
    imports: Math.max(link.before, link.after),
    name: project.elements.get(link.to)?.name ?? '',
    bad: link.problems.length > 0,
    cycle: link.problems.length > 0 && link.problems.every((problem) => problem.isCycle),
    move: false,
    dead: describeDeadLinks(project.dead, [link]),
  };
}

/** Lines of code, to be compared with others. */
const weightOf = ({ before, after }: { before: number; after: number }) => ({ before, after });

function describeItem(
  project: Project,
  module: ProjectModule,
  { color, icon, elements }: { color: string; icon: IconName; elements: ProjectElement[] },
): SchemeItem {
  return {
    ...{ id: module.id, label: module.name, title: module.short, color, icon },
    description: describe(project, module, elements),
    figure: module.after > 0 ? inLines(module.after) : '',
    change: `${signed(module.after - module.before)} рядків`,
    weight: weightOf(module),
    ...{ status: module.status, ghost: false, rows: null },
    dead: describeDead(
      project.dead.of(module.id),
      elements.filter(({ status }) => status !== 'removed').length,
      elements.length === 0,
    ),
  };
}

/** The whole application: columns are layers, and folders of the shared layer are unfolded. */
export function applicationScheme(project: Project, { canAdd = false } = {}): SchemeLevel {
  const elementsOf = new Map<string, ProjectElement[]>();
  for (const element of project.elements.values()) {
    elementsOf.set(element.module, [...(elementsOf.get(element.module) ?? []), element]);
  }
  const columns = project.layers.map((layer, index): SchemeColumn => {
    const color = colorOf(layer.name, index);
    const items = layer.modules.map((module): SchemeItem => {
      const elements = elementsOf.get(module.id) ?? [];
      const isFrame = elements.length > 0;
      elements.sort((a, b) => (a.name < b.name ? -1 : 1));
      const icon = isFrame
        ? (SHARED_ICONS[module.name] ?? 'package')
        : (LAYER_ICONS[layer.name] ?? 'package');
      return {
        ...describeItem(project, module, { color, icon, elements }),
        rows: isFrame
          ? elements.map((element) => {
              const { id, name, short, kind, status } = element;
              const users = usersOf(project, id).length;
              return {
                ...{ id, label: name, title: short, status, ghost: false as const },
                icon: kind === 'folder' ? ('file-directory-fill' as const) : ('file' as const),
                figure: users > 0 ? inModules(users) : status === 'removed' ? '' : 'ніхто',
                weight: weightOf(element),
                dead: describeDead(project.dead.of(id), 1, true),
              };
            })
          : null,
      };
    });
    return {
      ...{ id: layer.id, label: layer.name, items },
      count: items.filter(({ status }) => status !== 'removed').length,
      canSelect: !layer.isCore,
      canAdd: canAdd && !layer.isCore,
    };
  });
  const isUnfolded = (id: string): boolean => elementsOf.has(id);
  const links = [
    ...project.moduleLinks
      .filter((link) => !isUnfolded(link.from) && !isUnfolded(link.to))
      .map((link) => toLink(link, project, false)),
    ...project.elementLinks.map((link) => toLink(link, project, true)),
  ];
  const ghosts = new Map<string, string>();
  for (const { id, movedFrom, layer } of project.modules.values()) {
    const old = columns.find((column) => column.id === movedFrom?.layer);
    const now = columns.find((column) => column.id === layer);
    const item = now?.items.find((one) => one.id === id);
    if (!movedFrom || !old || !item) continue;
    // The old place keeps an outline, and a dashed line leads to the new one.
    const ghost = `ghost:${movedFrom.short}`;
    ghosts.set(ghost, id);
    old.items.push({
      ...item,
      ...{ id: ghost, title: movedFrom.short, label: movedFrom.short.split('/').at(-1) ?? '' },
      ...{ change: `тепер у ${now?.label}`, ghost: true, rows: null, dead: null },
    });
    links.push({
      ...{ id: linkId(ghost, id), from: ghost, to: id, imports: 1, name: '', status: null },
      ...{ bad: false, cycle: false, move: true, quiet: false, dead: null },
    });
  }
  return {
    scheme: {
      ...{ columns: columns.filter((one) => one.items.length > 0 || one.canAdd), links },
      isWhole: true,
    },
    sources: new Map(),
    ghosts,
  };
}

/** Segments look the same in every module. */
const PARTS: Record<string, { icon: IconName; color: string }> = {
  ui: { icon: 'paintbrush', color: 'pages' },
  model: { icon: 'gear', color: 'widgets' },
  api: { icon: 'code', color: 'entities' },
};

/** Whether the inside of a place has this file: a module, or an element of the shared layer. */
export const isFileOf = (project: Project, place: string, file: ProjectFile): boolean =>
  project.elements.get(place)?.files.includes(file.id) ?? file.module === place;

/** Whether there is something to see inside. A planned module has no files yet. */
export const canEnter = (project: Project, id: string): boolean => {
  const { before, after } = project.modules.get(id) ?? project.elements.get(id) ?? { before: 0, after: 0 };
  return before + after > 0;
};

/** Inside of a module or of an element: columns are its folders, and its neighbours stand at the edges. */
export function insideScheme(project: Project, place: string): SchemeLevel {
  const { modules, elements, files, fileLinks, elementUses } = project;
  const isElement = elements.has(place);
  const home = elements.get(place)?.module ?? place;
  const own = [...files.values()].filter((file) => isFileOf(project, place, file));
  const isOwn = (id: string): boolean => {
    const file = files.get(id);
    return file !== undefined && isFileOf(project, place, file);
  };
  const unfolded = new Set([...elements.values()].map((element) => element.module));
  const elementOf = new Map(
    [...elements.values()].flatMap(({ id, files: list }) => list.map((file) => [file, id] as const)),
  );
  /** A file outside is shown by its element or by its module. */
  const standsFor = (file: string): string | null =>
    elementOf.get(file) ?? files.get(file)?.module ?? null;
  /** The index file of a shared folder only passes its elements on. */
  const isIndex = (file: string): boolean =>
    !elementOf.has(file) && unfolded.has(files.get(file)?.module ?? '');

  const links = new Map<string, SchemeLink>();
  const sources = new Map<string, string[]>();
  const add = (from: string | null, to: string | null, link: ProjectLink): void => {
    if (from === null || to === null || from === to) return;
    const id = linkId(from, to);
    const known = links.get(id);
    const next = toLink({ ...link, id, from, to }, project, false);
    const dead = describeDeadLinks(project.dead, [link]);
    links.set(id, {
      ...{ ...next, name: '' },
      imports: next.imports + (known?.imports ?? 0),
      status: known && known.status !== next.status ? null : next.status,
      bad: next.bad || known?.bad === true,
      cycle: known?.bad ? known.cycle && (next.cycle || !next.bad) : next.cycle,
      dead: dead ?? known?.dead ?? null,
    });
    sources.set(id, [...(sources.get(id) ?? []), link.id]);
  };
  for (const link of fileLinks) {
    const [isFrom, isTo] = [isOwn(link.from), isOwn(link.to)];
    if (isFrom && isTo) add(link.from, link.to, link);
    else if (isTo && !(isElement && isIndex(link.from))) add(standsFor(link.from), link.to, link);
    // What is taken from the shared layer is known more exactly below.
    else if (isFrom && !unfolded.has(files.get(link.to)?.module ?? '')) {
      add(link.from, standsFor(link.to), link);
    }
  }
  // Others reach an element through the index of its folder, so they come to where that leads.
  const doors = isElement
    ? fileLinks.filter((link) => isIndex(link.from) && isOwn(link.to)).map((link) => link.to)
    : [];
  const entries = [...new Set(doors.length > 0 ? doors : own.slice(0, 1).map((file) => file.id))];
  const direct = new Set(fileLinks.filter((link) => isOwn(link.to)).map((link) => link.from));
  for (const use of elementUses) {
    if (isOwn(use.from)) {
      const target = elements.get(use.to)?.module ?? use.to;
      if (use.to !== place && (isElement || target !== home)) add(use.from, use.to, use);
    } else if (use.to === place && !direct.has(use.from) && !isIndex(use.from)) {
      for (const entry of entries) add(standsFor(use.from), entry, use);
    }
  }

  const layerIndex = (module: string): number =>
    project.layers.findIndex((layer) => layer.id === modules.get(module)?.layer);
  const neighbour = (id: string): SchemeItem | null => {
    const element = elements.get(id);
    const module = modules.get(element?.module ?? id);
    if (!module) return null;
    const index = layerIndex(module.id);
    const layer = project.layers[index]?.name ?? '';
    const isShared = unfolded.has(module.id);
    const icon = isShared ? SHARED_ICONS[module.name] : LAYER_ICONS[layer];
    const look = { color: colorOf(layer, index), icon: icon ?? ('package' as const) };
    if (!element) {
      const all = [...elements.values()].filter((one) => one.module === id);
      const item = describeItem(project, module, { ...look, elements: all });
      return { ...item, weight: null, label: module.short, dead: item.dead && { ...item.dead, isCut: false } };
    }
    const { description } = element;
    const users = usersOf(project, id).length;
    return {
      ...{ id, label: `${module.name}/${element.name}`, title: element.short, ...look },
      description: description
        ? { text: description.text, isGuess: false, source: SOURCES[description.source] }
        : {
            text: `Елемент ${module.short}. ${users === 0 ? 'Інші модулі його не використовують.' : `Його використовують модулів: ${users}.`}`,
            isGuess: true,
            source: description === null ? 'README немає' : '',
          },
      figure: element.after > 0 ? inLines(element.after) : '',
      change: `${signed(element.after - element.before)} рядків`,
      weight: null,
      ...{ status: element.status, ghost: false, rows: null },
      dead: describeDead(project.dead.of(id), 1, false),
    };
  };

  const base = `${elements.get(place)?.short ?? modules.get(place)?.short ?? ''}/`;
  const innerPath = (file: ProjectFile): string =>
    file.short.startsWith(base) ? file.short.slice(base.length) : file.name;
  const folderOf = (file: ProjectFile): string => {
    const [folder = '', ...rest] = innerPath(file).split('/');
    return rest.length > 0 ? folder : '';
  };
  const count = (end: 'from' | 'to', id: string): number =>
    fileLinks.filter((link) => link[end] === id && link.status !== 'removed').length;
  const fileItem = (file: ProjectFile, label: string): SchemeItem => {
    const [users, uses] = [count('to', file.id), count('from', file.id)];
    const used = users === 0 ? 'Жоден файл не імпортує.' : `Імпортують файлів: ${users}.`;
    return {
      ...{ id: file.id, label, title: file.path },
      ...(PARTS[folderOf(file)] ?? { icon: 'file', color: 'shared' }),
      description: {
        text:
          file.status === 'removed'
            ? 'Гілка прибрала цей файл.'
            : `${used} ${uses === 0 ? 'Сам нічого з проєкту не імпортує.' : `Сам імпортує ${inFiles(uses)}.`}`,
        ...{ isGuess: true, source: '' },
      },
      figure: file.after > 0 ? inLines(file.after) : '',
      change: `${signed(file.after - file.before)} рядків`,
      weight: weightOf(file),
      ...{ status: file.status, ghost: false, rows: null },
      dead: describeDead(project.dead.of(file.id), 1, false),
    };
  };

  const columns: SchemeColumn[] = [];
  const addColumn = (label: string, items: SchemeItem[]): void => {
    if (items.length === 0) return;
    columns.push({
      ...{ id: `column:${columns.length}`, label, items, canSelect: false, canAdd: false },
      count: items.filter(({ status }) => status !== 'removed').length,
    });
  };
  const outside = new Set(
    [...links.values()].flatMap(({ from, to }) => [from, to]).filter((id) => !files.has(id)),
  );
  const rankOf = (id: string): number => layerIndex(elements.get(id)?.module ?? id);
  const around = (isUpper: boolean): SchemeItem[] =>
    [...outside]
      .filter((id) => rankOf(id) < rankOf(home) === isUpper)
      .sort((x, y) => rankOf(x) - rankOf(y) || (x < y ? -1 : 1))
      .flatMap((id) => neighbour(id) ?? []);

  addColumn('Вищі шари', around(true));
  const folders = [...new Set(own.map(folderOf))].filter(Boolean);
  if (folders.length > MAX_FOLDER_FLOORS) {
    // The folder tells apart files with the same name.
    addColumn(modules.get(home)?.name ?? '', own.map((file) => fileItem(file, innerPath(file))));
  } else {
    const inFolder = (folder: string): SchemeItem[] => {
      const all = own.filter((file) => folderOf(file) === folder);
      return all.map((file) => {
        // A module may have many files called index.ts: their folder tells them apart.
        const isOnly = all.filter(({ name }) => name === file.name).length === 1;
        const start = folder === '' ? 0 : folder.length + 1;
        return fileItem(file, isOnly ? file.name : innerPath(file).slice(start));
      });
    };
    addColumn('файли', inFolder(''));
    const order = modules.get(place)?.parts.map((part) => part.name) ?? [];
    const rank = (folder: string): number => (order.indexOf(folder) + 1 || order.length + 1);
    folders.sort((x, y) => rank(x) - rank(y) || (x < y ? -1 : 1));
    for (const folder of folders) addColumn(folder, inFolder(folder));
  }
  addColumn('Цей шар і нижчі', around(false));
  const scheme = { columns, links: [...links.values()], isWhole: false };
  return { scheme, sources, ghosts: new Map() };
}
