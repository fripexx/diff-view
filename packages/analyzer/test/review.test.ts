import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { review, type Review, type ReviewOptions } from '../src/index.js';
import { createProject } from './project.js';

const TSCONFIG = '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }';
const LINES = Array.from({ length: 20 }, (_, i) => `export const line${i} = ${i};`).join('\n');
const SETTINGS = ['user.name=t', 'user.email=t@example.com', 'commit.gpgsign=false'].flatMap(
  (setting) => ['-c', setting],
);

/** A repository in a temporary folder, with its own identity. */
function createRepository(files: Record<string, string>) {
  const root = createProject({});
  const cacheFolder = createProject({});
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', root, ...SETTINGS, ...args], {
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  /** Null deletes a file. */
  const commit = (changes: Record<string, string | null>): string => {
    for (const [path, content] of Object.entries(changes)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      if (content === null) rmSync(join(root, path));
      else writeFileSync(join(root, path), content);
    }
    git('add', '-A');
    git('commit', '-q', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  commit(files);
  const compare = (options: ReviewOptions = {}) => review(root, { cacheFolder, ...options });
  return { root, cacheFolder, git, commit, compare };
}

const statuses = ({ diff }: Review) =>
  Object.fromEntries(
    diff.nodes
      .filter((node) => node.kind === 'file')
      .map((node) => [(node.after ?? node.before)?.path, node.status]),
  );

describe('review', () => {
  it('compares with the merge base, not with the tip of main', () => {
    const { git, commit, compare } = createRepository({ 'src/shared/lib/a.ts': 'a' });
    const start = git('rev-parse', 'HEAD');
    git('checkout', '-q', '-b', 'feature');
    commit({ 'src/shared/lib/b.ts': 'b' });
    git('checkout', '-q', 'main');
    commit({ 'src/shared/lib/only-main.ts': 'm' });

    const result = compare({ head: 'feature' });
    expect(result.source.mergeBase).toBe(start);
    // Compared with the tip of main, only-main.ts would look removed.
    expect(statuses(result)).toEqual({ 'src/shared/lib/b.ts': 'added' });
  });

  it('follows a renamed slice and lists changed files that are not in the graph', () => {
    const { git, commit, compare } = createRepository({
      'tsconfig.json': TSCONFIG,
      'src/features/share/index.ts': LINES,
      'src/shared/lib/a.test.ts': 'test',
      'src/pages/home/index.ts': `import '@/features/share';`,
    });
    git('checkout', '-q', '-b', 'feature');
    commit({
      'src/features/share/index.ts': null,
      'src/features/send/index.ts': `${LINES}\nexport const more = 1;`,
      'src/shared/lib/a.test.ts': 'changed',
      'src/pages/home/index.ts': `import '@/features/send';`,
      'README.md': 'text',
    });
    const result = compare();
    expect(statuses(result)).toEqual({
      'src/features/send/index.ts': 'moved',
      'src/pages/home/index.ts': 'changed',
    });
    expect(result.diff.nodes.find((node) => node.id === 'slice:src/features/send')?.status).toBe(
      'moved',
    );
    expect(result.diff.edges.modules).toEqual([]);
    expect(result.otherFiles).toEqual([
      { path: 'README.md', status: 'added', kind: 'not-source' },
      { path: 'src/shared/lib/a.test.ts', status: 'changed', kind: 'test' },
    ]);
  });

  it('marks violations as new or existing', () => {
    const { git, commit, compare } = createRepository({
      'tsconfig.json': TSCONFIG,
      'src/entities/user/index.ts': `import '@/entities/tag';`,
      'src/entities/tag/index.ts': '',
    });
    git('checkout', '-q', '-b', 'feature');
    commit({ 'src/shared/lib/a.ts': `import '@/entities/tag';` });
    const { current } = compare().violations;
    expect(current.map(({ status, violation }) => [violation.rule, status])).toEqual([
      ['layer-direction', 'new'],
      ['slice-isolation', 'existing'],
    ]);
  });

  it('uses the exclusions and the config of head for both sides', () => {
    const { git, commit, compare } = createRepository({
      'src/shared/lib/a.ts': 'a',
      'src/shared/legacy/old.ts': `import '../../entities/user';`,
      'src/entities/user/index.ts': '',
    });
    git('checkout', '-q', '-b', 'feature');
    commit({ '.archviewignore': 'src/shared/legacy/' });
    const ignored = compare();
    expect(ignored.diff.nodes).toEqual([]);
    expect(ignored.exclusions).toEqual({
      onlyInBase: [],
      onlyInHead: ['archviewignore: src/shared/legacy/'],
    });

    commit({ '.archviewignore': null, 'architecture.yaml': 'rules: { layer-direction: off }' });
    expect(compare().violations).toEqual({ current: [], resolved: [] });
  });

  it('tells apart links to elements, their changes and new words about them', () => {
    const { git, commit, compare } = createRepository({
      'tsconfig.json': TSCONFIG,
      'src/shared/ui/index.ts': `export * from './Text'; export * from './Icon';`,
      'src/shared/ui/Text/index.ts': 'export const Text = 1;',
      'src/shared/ui/Icon/index.ts': LINES,
      'src/pages/home/index.ts': `import { Text } from '@/shared/ui';`,
      'src/pages/home/README.md': '# home\n\nПерша сторінка.',
    });
    git('checkout', '-q', '-b', 'feature');
    commit({ 'src/pages/home/README.md': '# home\r\n\r\nГоловна сторінка.\r\n' });
    const words = compare();
    expect([words.diff.nodes, words.diff.edges.files, words.diff.elements]).toEqual([[], [], []]);
    expect(words.diff.descriptions).toMatchObject([
      {
        id: 'slice:src/pages/home',
        before: { text: 'Перша сторінка.' },
        after: { text: 'Головна сторінка.', path: 'src/pages/home/README.md' },
      },
    ]);

    commit({
      'src/shared/ui/index.ts': `export * from './Text'; export * from './Sign';`,
      'src/shared/ui/Icon/index.ts': null,
      'src/shared/ui/Sign/index.ts': `${LINES}\nexport const more = 1;`,
      'src/pages/home/index.ts': `import { line1 } from '@/shared/ui';`,
    });
    const { diff } = compare();
    // The folder of the elements is used as before, only not the same things.
    expect(diff.edges.modules).toEqual([]);
    expect(diff.elements.map(({ id, status, before }) => [id, status, before?.name])).toEqual([
      ['element:src/shared/ui/Sign', 'moved', 'Icon'],
    ]);
    expect(diff.elementLinks.map(({ to, status, link }) => [to, status, link.names])).toEqual([
      ['element:src/shared/ui/Sign', 'added', [{ name: 'line1', typeOnly: false }]],
      ['element:src/shared/ui/Text', 'removed', [{ name: 'Text', typeOnly: false }]],
    ]);
  });

  it('says where to look when the branch is merged already', () => {
    const { git, commit, compare } = createRepository({ 'src/shared/lib/a.ts': 'a' });
    git('checkout', '-q', '-b', 'feature');
    commit({ 'src/shared/lib/b.ts': 'b' });
    git('checkout', '-q', 'main');
    const before = commit({ 'src/shared/lib/c.ts': 'c' });
    git('merge', '-q', '--no-ff', '-m', 'merge', 'feature');
    commit({ 'src/shared/lib/d.ts': 'd' });

    const result = compare({ head: 'feature' });
    expect(result.diff.nodes).toEqual([]);
    expect(result.source.beforeMerge).toBe(before);
    expect(statuses(compare({ base: before, head: 'feature' }))).toEqual({
      'src/shared/lib/b.ts': 'added',
    });
  });

  it('unpacks long and non-ASCII paths, and leaves the repository as it was', () => {
    const path = `src/shared/lib/${'long-folder-name/'.repeat(7)}файл [id].ts`;
    const { root, cacheFolder, git, compare } = createRepository({ [path]: 'export {};' });
    const state = () => [
      git('status', '--porcelain'),
      git('worktree', 'list'),
      readdirSync(root, { recursive: true }).length,
    ];
    const before = state();
    const result = compare({ base: 'HEAD' });
    expect(result.diff.head.nodes.some((node) => node.path === path)).toBe(true);
    expect(state()).toEqual(before);
    expect(readdirSync(join(cacheFolder, 'v2'))).toEqual([git('rev-parse', 'HEAD')]);
  });

  it('explains unknown refs', () => {
    const { compare } = createRepository({ 'a.ts': '' });
    expect(() => compare({ head: 'nope' })).toThrow('Не знайдено гілку або коміт: nope');
    expect(() => compare({ head: '--all' })).toThrow('Не знайдено гілку або коміт: --all');
  });
});
