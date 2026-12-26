import { join } from 'node:path';
import { compareDeadEnds, evaluateDraft, findDeadEnds, type DeadEnds, type Graph } from '@archview/core';
import { describe, expect, it } from 'vitest';
import { emptyProject, findPreset, fsdPreset, loadConfig, scan, starterOperations } from '../src/index.js';
import { createProject, scanFiles } from './project.js';

const short = (id: string): string => id.replace(/^\w+:(?:src\/)?/, '');

/** `? unused shared/ui/Button`; the sign means that it is not sure. */
const tell = ({ items }: DeadEnds): string[] =>
  items.map(({ kind, id, isSure }) => `${isSure ? '' : '? '}${kind} ${short(id)}`);

const deadIn = (files: Record<string, string>): string[] => tell(findDeadEnds(scanFiles(files)));

const TSCONFIG = '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }';

/** The demo of the task: a widget that nobody uses holds a feature, an entity and an icon. */
const PROJECT = {
  'tsconfig.json': TSCONFIG,
  'src/app/main.ts': `import '@/pages/home';`,
  'src/pages/home/index.ts': `import { Button } from '@/shared/ui'; import { user } from '@/entities/user';`,
  'src/pages/lost/index.ts': `import { Button } from '@/shared/ui';`,
  'src/widgets/banner/index.ts': `import { vote } from '@/features/vote'; import { Icon } from '@/shared/ui';`,
  'src/features/vote/index.ts': `import { poll } from '@/entities/poll'; export const vote = 1;`,
  'src/entities/poll/index.ts': 'export const poll = 1;',
  'src/entities/alone/index.ts': 'export const alone = 1;',
  'src/entities/user/index.ts': `import { get } from '@/shared/api'; export const user = 1;`,
  'src/shared/api/index.ts': 'export const get = 1;',
  'src/shared/ui/index.ts': `export * from './Button'; export * from './Icon'; export * from './Unused';`,
  'src/shared/ui/Button/index.ts': `import { color } from '../../theme/colors'; export const Button = color;`,
  'src/shared/ui/Icon/index.ts': 'export const Icon = 1;',
  'src/shared/ui/Unused/index.ts': 'export const Unused = 1;',
  'src/shared/theme/colors.ts': 'export const color = 1;',
};

describe('dead ends', () => {
  it('are of three kinds, and used code is not among them', () => {
    const { entries, items } = findDeadEnds(scanFiles(PROJECT));
    expect(entries).toEqual([{ source: 'layer', path: 'src/app' }]);
    expect(tell({ items } as DeadEnds)).toEqual([
      'unused shared/ui/Unused',
      'dead-users shared/ui/Icon',
      'unused entities/alone',
      'dead-users entities/poll',
      'dead-users features/vote',
      'broken pages/lost',
      'broken widgets/banner',
    ].sort((a, b) => order(items, a) - order(items, b)));
    expect(items.find((item) => item.id.endsWith('poll'))?.users).toEqual(['slice:src/features/vote']);
  });

  it('may use each other in a circle', () => {
    expect(
      deadIn({
        'src/app/main.ts': '',
        'src/entities/a/index.ts': `import '../b';`,
        'src/entities/b/index.ts': `import '../a';`,
      }),
    ).toEqual(['dead-users entities/a', 'dead-users entities/b']);
  });

  it('do not include what the routes of Expo Router use, and the graph stays as it was', () => {
    const files = {
      ...PROJECT,
      'package.json': '{ "dependencies": { "expo-router": "*" } }',
      'src/app/main.ts': '',
      'src/app/_layout.tsx': `import '@/pages/home';`,
      'src/app/(tabs)/lost.tsx': `import '@/pages/lost';`,
      'src/app/lost.test.tsx': `import '@/widgets/banner';`,
    };
    const graph = scanFiles(files);
    const report = findDeadEnds(graph);
    expect(report.entries).toEqual([{ source: 'expo-router', path: 'src/app' }]);
    expect(tell(report)).not.toContain('broken pages/lost');
    expect(report.items.find((item) => item.id.endsWith('banner'))?.tests).toEqual([
      'src/app/lost.test.tsx',
    ]);
    expect(graph.nodes.some((node) => node.path.startsWith('src/app'))).toBe(false);
    expect(graph.edges.some((edge) => edge.from.includes('src/app'))).toBe(false);
  });

  it('are not told when nobody knows where the application starts', () => {
    const { 'src/app/main.ts': _, ...files } = PROJECT;
    expect(findDeadEnds(scanFiles(files))).toEqual({
      ...{ entries: [], items: [], typesOnly: [], untraced: [] },
    });
    // Files that a build starts with are found, and anything else can be set.
    const start = `import '@/pages/home';`;
    const found = [
      scanFiles({ ...files, 'src/main.ts': start, 'index.html': '<script type="module" src="/src/main.ts"></script>' }),
      scanFiles({ ...files, 'index.js': `import './src/main';`, 'src/main.ts': start, 'package.json': '{ "main": "index.js" }' }),
      scan(createProject({ ...files, 'src/start/main.ts': start }), { entries: ['src/start'] }),
    ];
    for (const graph of found) {
      const report = findDeadEnds(graph);
      expect(report.entries).toHaveLength(1);
      expect(tell(report)).toContain('broken pages/lost');
      expect(tell(report)).not.toContain('broken pages/home');
      expect(tell(report)).not.toContain('unused shared/ui/Button');
    }
  });

  it('can be told where the application starts by the config', () => {
    const root = createProject({ 'architecture.yaml': 'entries:\n  - ./src/start/\n' });
    expect(loadConfig(join(root, 'architecture.yaml')).entries).toEqual(['src/start']);
  });

  it('are used by tests at most, and only types are still a use', () => {
    const graph = scanFiles({
      ...PROJECT,
      'src/shared/ui/Unused/Unused.test.ts': `import { Unused } from './index';`,
      'src/entities/user/index.ts': `import type { Alone } from '@/entities/alone'; export const user = 1;`,
    });
    const report = findDeadEnds(graph);
    expect(report.items.find((item) => item.id.endsWith('Unused'))).toMatchObject({
      ...{ kind: 'unused', isSure: true, tests: ['src/shared/ui/Unused/Unused.test.ts'] },
    });
    expect(report.typesOnly.map(short)).toEqual(['entities/alone']);
    expect(tell(report)).not.toContain('unused entities/alone');
  });

  it('are only possible when the code hides what it uses', () => {
    const home = (code: string): string[] =>
      deadIn({ ...PROJECT, 'src/pages/home/index.ts': `import '@/shared/theme/colors'; ${code}` })
        .filter((line) => /shared\/ui/.test(line));
    const all = ['? unused shared/ui/Button', '? dead-users shared/ui/Icon', '? unused shared/ui/Unused'];
    // The lost page uses the button too.
    all[0] = '? dead-users shared/ui/Button';
    expect(home('')).toEqual(all.map((line) => line.slice(2)));
    for (const code of [
      `import * as ui from '@/shared/ui';`,
      `const ui = require('@/shared/ui');`,
      `const load = () => import('@/shared/ui');`,
      'const load = (name: string) => import(`@/shared/ui/${name}`);',
      `const load = (name: string) => require('../../shared/ui/' + name);`,
      `const all = import.meta.glob('../../shared/ui/*/index.ts');`,
      `const all = require.context('../../shared/ui');`,
    ]) {
      expect([code, home(code)]).toEqual([code, all]);
    }
    // The start of the path is unknown, so the place is only told.
    const report = findDeadEnds(
      scanFiles({ ...PROJECT, 'src/pages/home/index.ts': 'const load = (path: string) => import(path);' }),
    );
    expect(report.untraced).toEqual([{ path: 'src/pages/home/index.ts', line: 1, text: 'path' }]);
    const lost = findDeadEnds(scanFiles({ 'src/app/main.ts': `import './gone';` }));
    expect(lost.untraced).toEqual([{ path: 'src/app/main.ts', line: 1, text: './gone' }]);
  });

  it('are not sure when loading alone does something, or a tool uses the code', () => {
    const files = {
      ...PROJECT,
      'src/shared/ui/Unused/index.ts': 'export const Unused = 1; register(Unused);',
      'src/shared/ui/index.ts': `export * from './Button'; export * from './Unused'; import './setup';`,
      'src/shared/ui/setup.ts': 'globalThis.ready = true;',
      'src/shared/theme/dark.ts': 'export const dark = 1;',
      'src/shared/theme/light.ts': 'export const light = 1;',
      'tailwind.config.js': `const { dark } = require('./src/shared/theme/dark');`,
      'app.json': '{ "plugins": ["./src/shared/theme/light"] }',
    };
    const { items } = findDeadEnds(scanFiles(files));
    const reasons = Object.fromEntries(items.map(({ id, doubts }) => [short(id), doubts]));
    expect(reasons['shared/ui/Unused']).toEqual([
      { reason: 'runs-on-load', path: 'src/pages/home/index.ts' },
    ]);
    expect(reasons['shared/ui/setup.ts']).toBeUndefined();
    expect(reasons['shared/theme/dark.ts']).toEqual([{ reason: 'outside', path: 'tailwind.config.js' }]);
    expect(reasons['shared/theme/light.ts']).toEqual([{ reason: 'outside', path: 'app.json' }]);
  });

  it('do not include what an index file uses by itself', () => {
    const files = (index: string) => ({
      'src/app/main.ts': `import { list } from '../shared/lib';`,
      'src/shared/lib/index.ts': index,
      'src/shared/lib/one.ts': 'export const one = 1;',
      'src/shared/lib/two.ts': 'export const two = 1;',
    });
    expect(
      deadIn(files(`import { one } from './one'; export { two } from './two'; export const list = [one];`)),
    ).toEqual(['unused shared/lib/two.ts']);
  });

  it('of a branch are told apart from the old ones', () => {
    const base = scanFiles(PROJECT);
    const changed: Record<string, string> = {
      ...PROJECT,
      'src/pages/home/index.ts': `import { Button } from '@/shared/ui'; import '@/widgets/banner';`,
    };
    const { deadEndChanges } = compareDeadEnds(base, scanFiles(changed), (id) => id);
    const of = (status: string): string[] =>
      deadEndChanges.filter((item) => item.status === status).map((item) => short(item.id));
    expect(of('new')).toEqual(['shared/api', 'entities/user'].sort(byKind));
    expect(of('resolved')).toEqual(
      ['shared/ui/Icon', 'entities/poll', 'features/vote', 'widgets/banner'],
    );
    expect(deadEndChanges.find((item) => item.id.endsWith('entities/user'))?.lostUsers).toEqual([
      'src/pages/home',
    ]);
  });

  it('are found in a draft too', () => {
    const base: Graph = emptyProject(fsdPreset, 'new');
    const { diff } = evaluateDraft(base, starterOperations(fsdPreset), fsdPreset);
    expect(diff.deadEnds.entries).toHaveLength(1);
    expect(tell(diff.deadEnds)).toContain('unused pages/home');
  });

  it('know other presets', () => {
    const root = createProject({ 'src/main/index.ts': `import '../domain/a';`, 'src/domain/a/index.ts': '', 'src/domain/b/index.ts': '' });
    expect(tell(findDeadEnds(scan(root, { preset: findPreset('hexagonal') })))).toEqual(['unused domain/b']);
  });
});

/** Segments come before slices, because ids start with the kind. */
const byKind = (a: string, b: string): number => Number(b.startsWith('shared')) - Number(a.startsWith('shared'));
const order = (items: DeadEnds['items'], line: string): number =>
  items.findIndex((item) => line.endsWith(short(item.id)));
