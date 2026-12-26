import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scan } from '../src/index.js';
import { createProject, excludedPaths, filePaths, links, scanFiles } from './project.js';

const EMPTY = 'export {};';
const TSCONFIG = `{
  // Expo's base lives in node_modules.
  "extends": "expo/tsconfig.base",
  "compilerOptions": { "paths": { "@/*": ["./src/*"], }, /* "a": 1 */ },
}`;

describe('resolution', () => {
  it('resolves tsconfig aliases, folders and compiled extensions', () => {
    const graph = scanFiles({
      'tsconfig.json': TSCONFIG,
      'src/pages/home/index.ts': `
        import '@/shared/ui';
        import '@/shared/lib/date';
        import './model.js';
        import '.';
      `,
      'src/pages/home/model.ts': `import '..';`,
      'src/pages/index.ts': EMPTY,
      'src/shared/ui/index.tsx': EMPTY,
      'src/shared/lib/date.ts': EMPTY,
    });
    expect(links(graph.edges)).toEqual([
      'src/pages/home/index.ts -> src/pages/home/index.ts',
      'src/pages/home/index.ts -> src/pages/home/model.ts',
      'src/pages/home/index.ts -> src/shared/lib/date.ts',
      'src/pages/home/index.ts -> src/shared/ui/index.tsx',
      'src/pages/home/model.ts -> src/pages/index.ts',
    ]);
    expect(graph.unresolved).toEqual([]);
    expect(graph.warnings).toEqual([]);
  });

  it('follows extends, baseUrl, project references and package.json imports', () => {
    const graph = scanFiles({
      'package.json': '{ "imports": { "#lib/*": { "types": "./src/shared/lib/*.ts" } } }',
      'tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }',
      'tsconfig.app.json': '{ "extends": "./config/base" }',
      'config/base.json':
        '{ "compilerOptions": { "baseUrl": "../src", "paths": { "~ui": ["shared/ui/index"] } } }',
      'src/shared/ui/index.ts': EMPTY,
      'src/shared/lib/a.ts': EMPTY,
      'src/shared/api/index.ts': `import '~ui'; import 'shared/lib/a'; import '#lib/a';`,
    });
    expect(graph.edges.map((edge) => [edge.to, edge.imports])).toEqual([
      ['file:src/shared/lib/a.ts', 2],
      ['file:src/shared/ui/index.ts', 1],
    ]);
  });

  it('points imports at the plain file and links platform files to it', () => {
    const graph = scanFiles({
      'src/shared/lib/index.ts': `import './storage'; import './haptics'; import './storage.web';`,
      'src/shared/lib/storage.ts': EMPTY,
      'src/shared/lib/storage.web.ts': EMPTY,
      'src/shared/lib/haptics.ios.ts': EMPTY,
      'src/shared/lib/haptics.android.ts': EMPTY,
    });
    expect(links(graph.edges)).toEqual([
      'src/shared/lib/index.ts -> src/shared/lib/haptics.ios.ts',
      'src/shared/lib/index.ts -> src/shared/lib/storage.ts',
      'src/shared/lib/index.ts -> src/shared/lib/storage.web.ts',
    ]);
    const node = (path: string) => graph.nodes.find((candidate) => candidate.path === path);
    expect(node('src/shared/lib/storage.web.ts')).toMatchObject({
      platform: 'web',
      variantOf: 'file:src/shared/lib/storage.ts',
    });
    expect(node('src/shared/lib/haptics.android.ts')).toMatchObject({
      platform: 'android',
      variantOf: 'file:src/shared/lib/haptics.ios.ts',
    });
    expect(node('src/shared/lib/haptics.ios.ts')).not.toHaveProperty('variantOf');
  });

  it('gives the same graph without node_modules', () => {
    const root = createProject({
      'package.json': '{ "dependencies": { "react": "1", "@scope/kit": "1" } }',
      'tsconfig.json': TSCONFIG,
      'node_modules/react/index.js': EMPTY,
      'node_modules/expo/tsconfig.base.json': '{ "compilerOptions": { "paths": { "x": ["y"] } } }',
      'src/shared/ui/index.tsx': `
        import 'react';
        import type { FC } from 'react/jsx-runtime';
        import '@scope/kit/button';
        import 'fs';
        import 'node:path';
        import 'phantom';
        import 'virtual:icons';
      `,
    });
    const before = scan(root);
    rmSync(join(root, 'node_modules'), { recursive: true });
    const after = scan(root);

    expect(after).toEqual({
      ...before,
      excluded: before.excluded.filter((item) => item.path !== 'node_modules'),
    });
    expect(
      after.externals.map(({ name, kind, declared, imports }) => [name, kind, declared, imports]),
    ).toEqual([
      ['@scope/kit', 'package', true, 1],
      ['node:fs', 'builtin', true, 1],
      ['node:path', 'builtin', true, 1],
      ['phantom', 'package', false, 1],
      ['react', 'package', true, 2],
      ['virtual:icons', 'virtual', true, 1],
    ]);
    expect(after.unresolved).toEqual([]);
  });

  it('reports what it cannot resolve instead of dropping it', () => {
    const graph = scanFiles({
      'tsconfig.json': '{ "compilerOptions": { "paths": { "app-ui/*": ["./src/shared/ui/*"] } } }',
      'src/shared/lib/index.ts': [
        `import './missing';`,
        `import '@/typo';`,
        `import 'app-ui/missing';`,
        `import './Date';`,
        `require(name);`,
      ].join('\n'),
      'src/shared/lib/date.ts': EMPTY,
    });
    expect(graph.unresolved.map(({ specifier, line, reason }) => [specifier, line, reason])).toEqual([
      ['./missing', 1, 'not-found'],
      ['@/typo', 2, 'not-found'],
      ['app-ui/missing', 3, 'not-found'],
      // Would work on Windows and macOS, and break on Linux.
      ['./Date', 4, 'not-found'],
      ['name', 5, 'not-literal'],
    ]);
    expect(graph.externals).toEqual([]);
  });

  it('lists imports of assets, tests and excluded files apart from edges', () => {
    const graph = scanFiles({
      '.archviewignore': 'generated',
      'src/shared/ui/index.ts': `
        import './styles.css';
        import './logo.png';
        import './fake.test';
        import './generated/api';
      `,
      'src/shared/ui/styles.css': '',
      'src/shared/ui/logo@2x.png': '',
      'src/shared/ui/fake.test.ts': EMPTY,
      'src/shared/ui/generated/api.ts': EMPTY,
    });
    expect(graph.edges).toEqual([]);
    expect(graph.unresolved).toEqual([]);
    expect(graph.skippedImports.map(({ target, reason }) => [target, reason])).toEqual([
      ['src/shared/ui/styles.css', 'asset'],
      ['src/shared/ui/logo@2x.png', 'asset'],
      ['src/shared/ui/fake.test.ts', 'test'],
      ['src/shared/ui/generated/api.ts', 'excluded'],
    ]);
  });
});

describe('roll-up', () => {
  const graph = () =>
    scanFiles({
      'tsconfig.json': TSCONFIG,
      'src/app/providers/index.ts': `import '@/pages/home';`,
      'src/pages/home/index.ts': `export * from './ui/Page';`,
      'src/pages/home/ui/Page.tsx': `
        import { a } from '@/features/share';
        import type { B } from '@/features/share';
        import '@/shared/ui/Button';
        const lazy = () => import('@/shared/ui/Modal');
      `,
      'src/features/share/index.ts': `import type { C } from '@/shared/ui/Button';`,
      'src/shared/ui/Button.tsx': `import '../lib/cn';`,
      'src/shared/ui/Modal.tsx': `import './Button';`,
      'src/shared/lib/cn.ts': `${EMPTY}\n\nconst x = 1;`,
      'src/shared/lib/cn.test.ts': `import './cn';\nimport '../ui/Button';`,
      'worker/index.ts': `import '../src/shared/lib/cn';`,
    });

  it('sums file edges between modules and between layers', () => {
    const { rollups } = graph();
    expect(links(rollups.modules)).toEqual([
      'worker/index.ts -> src/shared/lib',
      'src/app/providers -> src/pages/home',
      'src/shared/ui -> src/shared/lib',
      'src/features/share -> src/shared/ui',
      'src/pages/home -> src/shared/ui',
      'src/pages/home -> src/features/share',
    ]);
    const find = (from: string, to: string) =>
      rollups.modules.find((edge) => edge.from === from && edge.to === to);
    expect(find('slice:src/pages/home', 'slice:src/features/share')).toMatchObject({
      imports: 2,
      typeImports: 1,
      typeOnly: false,
      loading: 'static',
    });
    expect(find('slice:src/pages/home', 'segment:src/shared/ui')).toMatchObject({
      imports: 2,
      dynamicImports: 1,
      loading: 'mixed',
    });
    expect(find('slice:src/features/share', 'segment:src/shared/ui')).toMatchObject({
      imports: 1,
      typeOnly: true,
    });
    expect(rollups.layers.map((edge) => [edge.from, edge.to, edge.imports])).toEqual([
      ['file:worker/index.ts', 'layer:src/shared', 1],
      ['layer:src/app', 'layer:src/pages', 1],
      ['layer:src/features', 'layer:src/shared', 1],
      ['layer:src/pages', 'layer:src/features', 2],
      ['layer:src/pages', 'layer:src/shared', 2],
    ]);
  });

  it('builds the tree and counts tests apart from the code', () => {
    const { nodes, tests } = graph();
    const node = (id: string) => nodes.find((candidate) => candidate.id === id);
    expect(node('segment:src/pages/home/ui')?.parent).toBe('slice:src/pages/home');
    expect(node('slice:src/pages/home')?.parent).toBe('layer:src/pages');
    expect(node('segment:src/shared/lib')?.parent).toBe('layer:src/shared');
    expect(node('file:worker/index.ts')?.parent).toBeNull();
    expect(node('layer:src/shared')).toMatchObject({
      files: 3,
      loc: 4,
      internalImports: 2,
      tests: { files: 1, loc: 2 },
    });
    expect(node('file:src/shared/lib/cn.test.ts')).toBeUndefined();
    expect(tests).toEqual({ files: 1, loc: 2, paths: ['src/shared/lib/cn.test.ts'] });
  });
});

describe('exclusions', () => {
  it('skips the default folders at any depth', () => {
    const graph = scanFiles({
      'src/shared/lib/a.ts': EMPTY,
      'node_modules/x/index.js': EMPTY,
      'packages/x/dist/index.js': EMPTY,
      '.expo/types/router.d.ts': EMPTY,
      'coverage/a.js': EMPTY,
      'build/a.js': EMPTY,
      '.vscode/a.js': EMPTY,
      '.idea/a.js': EMPTY,
    });
    expect(filePaths(graph)).toEqual(['src/shared/lib/a.ts']);
    expect(graph.excluded.every((item) => item.source === 'default')).toBe(true);
    expect(excludedPaths(graph)).toHaveLength(7);
  });

  it('adds patterns from .archviewignore and restores defaults with !', () => {
    const graph = scanFiles({
      '.archviewignore': '# comment\n!dist\nsrc/shared/legacy/\n*.gen.ts\n',
      'dist/a.js': EMPTY,
      'build/a.js': EMPTY,
      'src/shared/legacy/a.ts': EMPTY,
      'src/shared/lib/a.ts': EMPTY,
      'src/shared/lib/b.gen.ts': EMPTY,
    });
    expect(filePaths(graph)).toEqual(['dist/a.js', 'src/shared/lib/a.ts']);
    expect(graph.excluded).toEqual([
      { path: 'build', type: 'directory', source: 'default', pattern: 'build/' },
      {
        path: 'src/shared/legacy',
        type: 'directory',
        source: 'archviewignore',
        pattern: 'src/shared/legacy/',
        sourceFiles: 1,
      },
      {
        path: 'src/shared/lib/b.gen.ts',
        type: 'file',
        source: 'archviewignore',
        pattern: '*.gen.ts',
        sourceFiles: 1,
      },
    ]);
  });

  it('respects .gitignore, nested ones included, and lets .archviewignore override it', () => {
    const files = {
      '.gitignore': '/generated/\n',
      'packages/x/.gitignore': 'tmp\n/only-here.ts\n',
      'generated/a.ts': EMPTY,
      'packages/x/deep/tmp/a.ts': EMPTY,
      'packages/x/only-here.ts': EMPTY,
      'packages/x/deep/only-here.ts': EMPTY,
      'tmp/a.ts': EMPTY,
    };
    expect(filePaths(scanFiles(files))).toEqual(['packages/x/deep/only-here.ts', 'tmp/a.ts']);
    expect(filePaths(scanFiles({ ...files, '.archviewignore': '!/generated/' }))).toContain(
      'generated/a.ts',
    );
  });

  describe('Expo Router', () => {
    const expo = '{ "dependencies": { "expo-router": "1" } }';
    const routes = { 'src/app/index.tsx': EMPTY, 'src/pages/home/index.ts': EMPTY };

    it('excludes src/app only in a project that uses it', () => {
      const graph = scanFiles({ ...routes, 'package.json': expo });
      expect(filePaths(graph)).toEqual(['src/pages/home/index.ts']);
      expect(graph.excluded).toMatchObject([{ source: 'expo-router', sourceFiles: 1 }]);
      expect(filePaths(scanFiles({ ...routes, 'package.json': '{}' }))).toHaveLength(2);
    });

    it('keeps src/app as a layer when the routes are in app/', () => {
      const graph = scanFiles({ ...routes, 'app/index.tsx': EMPTY, 'package.json': expo });
      expect(excludedPaths(graph)).toEqual(['app']);
      expect(graph.nodes.some((node) => node.id === 'layer:src/app')).toBe(true);
    });

    it('uses the folder configured in app.json', () => {
      const graph = scanFiles({
        ...routes,
        'src/routes/index.tsx': EMPTY,
        'package.json': expo,
        'app.json': '{ "expo": { "plugins": [["expo-router", { "root": "./src/routes" }]] } }',
      });
      expect(excludedPaths(graph)).toEqual(['src/routes']);
    });

    it('can be restored with !', () => {
      const graph = scanFiles({ ...routes, 'package.json': expo, '.archviewignore': '!src/app' });
      expect(filePaths(graph)).toHaveLength(2);
    });
  });
});

it('finds layers in the root when there is no src', () => {
  const graph = scanFiles({ 'shared/lib/a.ts': EMPTY, 'entities/user/index.ts': EMPTY });
  expect(graph.project.sourceRoot).toBe('.');
  expect(graph.nodes.map((node) => node.id)).toContain('slice:entities/user');
});

it('changes nothing in the scanned folder', () => {
  const root = createProject({ 'package.json': '{}', 'src/shared/lib/a.ts': EMPTY });
  const before = readdirSync(root, { recursive: true });
  scan(root);
  expect(readdirSync(root, { recursive: true })).toEqual(before);
  expect(readFileSync(join(root, 'src/shared/lib/a.ts'), 'utf8')).toBe(EMPTY);
});

it('restores a single file the way the README describes', () => {
  const graph = scanFiles({
    'package.json': '{ "dependencies": { "expo-router": "1" } }',
    'src/app/_layout.tsx': EMPTY,
    'src/app/index.tsx': EMPTY,
    '.archviewignore': '!src/app\nsrc/app/*\n!src/app/_layout.tsx\n',
  });
  expect(filePaths(graph)).toEqual(['src/app/_layout.tsx']);
});
