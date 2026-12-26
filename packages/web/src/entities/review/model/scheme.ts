import { inLines, plural, pluralWord } from '@/shared/lib';
import type { SchemeColumn, SchemeItem, SchemeLink, SchemeModel, SchemeText } from '@/shared/scheme';
import type { IconName } from '@/shared/ui';
import {
  usersOf,
  type ElementLink,
  type Project,
  type ProjectElement,
  type ProjectLink,
  type ProjectModule,
} from './project';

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

const isPresent = ({ status }: { status: unknown }): boolean => status !== 'removed';

function toLink(link: ProjectLink | ElementLink, project: Project, quiet: boolean): SchemeLink {
  return {
    ...{ id: link.id, from: link.from, to: link.to, status: link.status, quiet },
    imports: Math.max(link.before, link.after),
    name: project.elements.get(link.to)?.name ?? '',
    bad: link.problems.length > 0,
  };
}

/** The whole application: columns are layers, and folders of the shared layer are unfolded. */
export function applicationScheme(project: Project): SchemeModel {
  const elementsOf = new Map<string, ProjectElement[]>();
  for (const element of [...project.elements.values()].filter(isPresent)) {
    elementsOf.set(element.module, [...(elementsOf.get(element.module) ?? []), element]);
  }
  const columns = project.layers.map((layer, index): SchemeColumn => {
    const color = COLORS.includes(layer.name) ? layer.name : COLORS[index % COLORS.length];
    const modules = layer.modules.filter(isPresent);
    const items = modules.map((module): SchemeItem => {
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
        status: module.status,
        rows: isFrame
          ? elements.map(({ id, name, short, kind, status }) => {
              const users = usersOf(project, id).length;
              return {
                ...{ id, label: name, title: short, status },
                icon: kind === 'folder' ? ('file-directory-fill' as const) : ('file' as const),
                figure: users > 0 ? inModules(users) : 'ніхто',
              };
            })
          : null,
      };
    });
    return {
      ...{ id: layer.id, label: layer.name, items, count: items.length },
      canSelect: !layer.isCore,
    };
  });
  const isUnfolded = (id: string): boolean => elementsOf.has(id);
  const links = [
    ...project.moduleLinks
      .filter((link) => !isUnfolded(link.from) && !isUnfolded(link.to))
      .map((link) => toLink(link, project, false)),
    ...project.elementLinks.map((link) => toLink(link, project, true)),
  ].filter(isPresent);
  return { columns: columns.filter(({ items }) => items.length > 0), links };
}
