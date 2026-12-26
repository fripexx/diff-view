import { inLines, plural, pluralWord, signed } from '@/shared/lib';
import type { SchemeColumn, SchemeItem, SchemeLink, SchemeModel, SchemeText } from '@/shared/scheme';
import type { Level } from './levels';
import type { IconName } from '@/shared/ui';
import {
  linkId,
  usersOf,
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
const inModules = (count: number): string => plural(count, 'модуль', 'модулі', 'модулів');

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
  };
}

/** The whole application: columns are layers, and folders of the shared layer are unfolded. */
export function applicationScheme(project: Project, { canAdd = false } = {}): SchemeLevel {
  const elementsOf = new Map<string, ProjectElement[]>();
  for (const element of project.elements.values()) {
    elementsOf.set(element.module, [...(elementsOf.get(element.module) ?? []), element]);
  }
  const columns = project.layers.map((layer, index): SchemeColumn => {
    const color = COLORS.includes(layer.name) ? layer.name : COLORS[index % COLORS.length];
    const items = layer.modules.map((module): SchemeItem => {
      const elements = elementsOf.get(module.id) ?? [];
      const isFrame = elements.length > 0;
      elements.sort((a, b) => (a.name < b.name ? -1 : 1));
      return {
        ...{ id: module.id, label: module.name, title: module.short, color: color ?? 'shared' },
        icon: isFrame
          ? (SHARED_ICONS[module.name] ?? 'package')
          : (LAYER_ICONS[layer.name] ?? 'package'),
        description: describe(project, module, elements),
        figure: module.after > 0 ? inLines(module.after) : '',
        change: `${signed(module.after - module.before)} рядків`,
        ...{ status: module.status, ghost: false },
        rows: isFrame
          ? elements.map(({ id, name, short, kind, status }) => {
              const users = usersOf(project, id).length;
              return {
                ...{ id, label: name, title: short, status, ghost: false as const },
                icon: kind === 'folder' ? ('file-directory-fill' as const) : ('file' as const),
                figure: users > 0 ? inModules(users) : status === 'removed' ? '' : 'ніхто',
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
      ...{ change: `тепер у ${now?.label}`, ghost: true, rows: null },
    });
    links.push({
      ...{ id: linkId(ghost, id), from: ghost, to: id, imports: 1, name: '', status: null },
      ...{ bad: false, cycle: false, move: true, quiet: false },
    });
  }
  return {
    scheme: { columns: columns.filter((one) => one.items.length > 0 || one.canAdd), links },
    sources: new Map(),
    ghosts,
  };
}
