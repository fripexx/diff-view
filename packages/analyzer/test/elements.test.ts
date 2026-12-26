import type { Graph } from '@archview/core';
import { describe, expect, it } from 'vitest';
import { findPreset, scan } from '../src/index.js';
import { createProject, scanFiles } from './project.js';

const TSCONFIG = '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }';

const SHARED = {
  'tsconfig.json': TSCONFIG,
  // Barrels of every kind on the way to the elements.
  'src/shared/ui/index.ts': `
    export * from './Button';
    export { Poster as Picture } from './Poster';
    import Icon from './Icon';
    export { Icon };
    export * as forms from './forms';
    export const VERSION = 1;
  `,
  'src/shared/ui/Button/index.ts': `export { Button, type ButtonProps } from './Button'; export * from './styles';`,
  'src/shared/ui/Button/Button.tsx': 'export const Button = 1; export interface ButtonProps {}',
  'src/shared/ui/Button/styles.ts': 'export const { red, dark: { blue } } = {} as any;',
  'src/shared/ui/Poster/index.ts': `import { locale } from '../../lib'; export const Poster = locale;`,
  'src/shared/ui/Icon/index.ts': 'export default function Icon() {}',
  'src/shared/ui/forms/input.ts': 'export const Input = 1;',
  'src/shared/ui/forms/index.ts': `export * from './input';`,
  'src/shared/lib/index.ts': `export * from './locale'; export * from './layout/useWidth'; export * from './index';`,
  'src/shared/lib/locale.ts': 'export const locale = 1; export type Locale = string;',
  'src/shared/lib/locale.web.ts': 'export const locale = 2;',
  'src/shared/lib/layout/useWidth.ts': 'export const useWidth = 1;',
};

const short = (id: string): string => id.replace('src/', '').replace(/^\w+:shared\//, '');

/** Links of one page: `ui/Button: Button, ButtonProps type`. */
const linksOf = (code: string): string[] => {
  const graph = scanFiles({ ...SHARED, 'src/pages/home/index.ts': code });
  return graph.elementLinks
    .filter((link) => link.from === 'slice:src/pages/home')
    .map(({ to, names, typeOnly }) => {
      const list = names.map((item) => `${item.name}${item.typeOnly ? ' type' : ''}`).join(', ');
      return `${to.split(':')[0]} ${short(to)}: ${list}${typeOnly ? ' (types)' : ''}`;
    });
};

describe('elements', () => {
  it('are the direct children of the folders in the shared layer', () => {
    const { elements } = scanFiles(SHARED);
    expect(elements.map(({ id, kind, name, files }) => [short(id), kind, name, files.length])).toEqual([
      ['lib/layout', 'folder', 'layout', 1],
      ['lib/locale.ts', 'file', 'locale', 2],
      ['ui/Button', 'folder', 'Button', 3],
      ['ui/Icon', 'folder', 'Icon', 1],
      ['ui/Poster', 'folder', 'Poster', 1],
      ['ui/forms', 'folder', 'forms', 2],
    ]);
  });

  it('are found behind index files', () => {
    expect(
      linksOf(`
        import { Button as B, blue, Picture, Icon, forms } from '@/shared/ui';
        import { locale, useWidth } from '../../shared/lib';
        import { Input } from '@/shared/ui/forms/input';
      `),
    ).toEqual([
      'element lib/layout: useWidth',
      'element lib/locale.ts: locale',
      'element ui/Button: Button, blue',
      'element ui/Icon: Icon',
      'element ui/Poster: Picture',
      'element ui/forms: Input, forms',
    ]);
  });

  it('know what is used only as a type', () => {
    expect(
      linksOf(`
        import type { ButtonProps } from '@/shared/ui';
        import { type Locale } from '@/shared/lib';
      `),
    ).toEqual(['element lib/locale.ts: Locale type (types)', 'element ui/Button: ButtonProps type (types)']);
    expect(
      linksOf(`
        import { Button, type ButtonProps } from '@/shared/ui';
        export type { ButtonProps } from '@/shared/ui/Button';
      `),
    ).toEqual(['element ui/Button: Button, ButtonProps type']);
  });

  it('give way to the folder when the import does not say what it needs', () => {
    expect(linksOf(`import * as ui from '@/shared/ui';`)).toEqual(['segment ui: *']);
    expect(linksOf(`import '@/shared/ui';`)).toEqual(['segment ui: ']);
    expect(linksOf(`const ui = () => import('@/shared/ui');`)).toEqual(['segment ui: ']);
    expect(linksOf(`import { VERSION, missing } from '@/shared/ui';`)).toEqual([
      'segment ui: VERSION, missing',
    ]);
    // The path itself tells it here.
    expect(
      linksOf(`import * as a from '@/shared/ui/Button'; const b = () => import('@/shared/ui/Icon');`),
    ).toEqual(['element ui/Button: *', 'element ui/Icon: ']);
  });

  it('are linked with each other, but not with the index that lists them', () => {
    const { elementLinks } = scanFiles(SHARED);
    expect(elementLinks.map(({ from, to }) => [short(from), short(to)])).toEqual([
      ['ui/Poster', 'lib/locale.ts'],
    ]);
  });

  it('do not change the links between files and modules', () => {
    const graph = scanFiles({
      ...SHARED,
      'src/pages/home/index.ts': `import { Button } from '@/shared/ui';`,
    });
    const own = graph.edges.filter((edge) => edge.from === 'file:src/pages/home/index.ts');
    expect(own.map((edge) => edge.to)).toEqual(['file:src/shared/ui/index.ts']);
  });

  it('exist only when the preset has a shared layer', () => {
    const files = { 'src/main/index.ts': `import '../data/db';`, 'src/data/db/index.ts': '' };
    const graph = scan(createProject(files), { preset: findPreset('layered') });
    expect([graph.elements, graph.elementLinks]).toEqual([[], []]);
  });
});

describe('descriptions', () => {
  const descriptionsOf = ({ nodes, elements }: Graph) =>
    Object.fromEntries(
      [...nodes, ...elements].flatMap((item) =>
        'description' in item
          ? [[short(item.id).replace(/^\w+:/, ''), item.description && `${item.description.source}: ${item.description.text}`]]
          : [],
      ),
    );

  it('come from the README beside the index, then from the only one deeper', () => {
    const graph = scanFiles({
      'src/app/providers/index.ts': '',
      'src/app/README.md': 'Запуск.',
      'src/pages/home/index.ts': '',
      'src/pages/home/README.md': '# home\n\nГоловна.',
      'src/pages/home/ui/README.md': '# ui\n\nНе про сторінку.',
      'src/widgets/hero/index.ts': '',
      'src/widgets/hero/ui/Hero/README.md': '# Hero\n\nБанер.',
      'src/widgets/menu/index.ts': '',
      'src/widgets/menu/ui/A/README.md': 'A',
      'src/widgets/menu/ui/B/README.md': 'B',
      'src/features/empty/index.ts': '',
      'src/features/empty/README.md': '# empty\n',
      'src/shared/ui/Text/index.ts': '',
      'src/shared/ui/Text/README.md': '# Text\n\nТекст.',
      'src/shared/ui/Icon/index.ts': '',
    });
    expect(descriptionsOf(graph)).toEqual({
      app: 'readme: Запуск.',
      'pages/home': 'readme: Головна.',
      'widgets/hero': 'nested: Банер.',
      'widgets/menu': null,
      'features/empty': null,
      // It has one README inside, but that one is about an element.
      ui: null,
      'ui/Text': 'readme: Текст.',
      'ui/Icon': null,
    });
  });

  it('leave ignored files alone', () => {
    const graph = scanFiles({
      '.gitignore': 'README.md',
      'src/pages/home/index.ts': '',
      'src/pages/home/README.md': 'text',
    });
    expect(descriptionsOf(graph)).toEqual({ 'pages/home': null });
    expect(graph.excluded).toEqual([]);
  });
});
