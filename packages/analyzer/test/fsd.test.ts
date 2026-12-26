import { join } from 'node:path';
import { checkGraph } from '@archview/core';
import { describe, expect, it } from 'vitest';
import { fsdPreset, loadConfig, scan } from '../src/index.js';
import { createProject } from './project.js';

const EMPTY = 'export {};';
const FILES = {
  'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }',
  'src/app/index.ts': EMPTY,
  'src/app/store/index.ts': EMPTY,
  'src/pages/home/index.ts': EMPTY,
  'src/features/share/index.ts': EMPTY,
  'src/features/share/model/a.ts': EMPTY,
  'src/features/share/@x/like.ts': EMPTY,
  'src/entities/user/index.ts': EMPTY,
  'src/entities/post/index.ts': EMPTY,
  'src/entities/post/@x/user.ts': EMPTY,
  'src/entities/tag/index.ts': EMPTY,
  'src/shared/ui/index.ts': EMPTY,
  'src/shared/ui/Button/index.ts': EMPTY,
  'src/shared/ui/Button/Button.ts': EMPTY,
  'src/shared/lib/index.ts': EMPTY,
};

const violations = (file: string, source: string) =>
  checkGraph(scan(createProject({ ...FILES, [file]: source })), fsdPreset.rules).violations;

/** Rules broken by one more file with the given imports. */
const check = (file: string, ...imports: string[]): string[] =>
  violations(file, imports.map((path) => `import '${path}';`).join('\n')).map((item) => item.rule);

describe('FSD rules', () => {
  it('allows imports from lower layers through the public API', () => {
    const imports = ['@/features/share', '@/entities/user', '@/shared/ui'];
    expect(check('src/pages/home/ui.ts', ...imports)).toEqual([]);
  });

  it('forbids imports from higher layers, types included', () => {
    expect(check('src/entities/user/a.ts', '@/features/share')).toEqual(['layer-direction']);
    expect(check('src/shared/lib/a.ts', '@/app')).toEqual(['layer-direction']);
    expect(
      violations('src/shared/lib/a.ts', `import type { A } from '@/entities/user';`),
    ).toMatchObject([{ rule: 'layer-direction', typeOnly: true }]);
  });

  it('forbids imports between slices of a layer, but not inside app and shared', () => {
    expect(check('src/entities/user/a.ts', '@/entities/tag')).toEqual(['slice-isolation']);
    expect(check('src/shared/lib/a.ts', '@/shared/ui')).toEqual([]);
    expect(check('src/app/routes/a.ts', '@/app/store')).toEqual([]);
  });

  it('forbids imports past the public API', () => {
    expect(check('src/pages/home/a.ts', '@/features/share/model/a')).toEqual(['public-api']);
    // A slice may reach into itself.
    expect(check('src/features/share/b.ts', './model/a')).toEqual([]);
    // Files outside of the layers are outside of the slice too.
    expect(check('worker/index.ts', '../src/features/share/model/a')).toEqual(['public-api']);
  });

  it('allows an index of a component in shared', () => {
    expect(check('src/pages/home/a.ts', '@/shared/ui/Button')).toEqual([]);
    expect(check('src/pages/home/a.ts', '@/shared/ui/Button/Button')).toEqual([
      'shared-public-api',
    ]);
  });

  it('allows @x only to the entity it is named after', () => {
    expect(check('src/entities/user/a.ts', '@/entities/post/@x/user')).toEqual([]);
    expect(check('src/entities/tag/a.ts', '@/entities/post/@x/user')).toEqual([
      'slice-isolation',
      'public-api',
    ]);
    expect(check('src/pages/home/a.ts', '@/entities/post/@x/user')).toEqual(['public-api']);
  });

  it('does not allow @x outside of entities', () => {
    expect(check('src/features/like/index.ts', '@/features/share/@x/like')).toEqual([
      'slice-isolation',
      'public-api',
    ]);
  });
});

describe('architecture.yaml', () => {
  const load = (text: string) =>
    loadConfig(join(createProject({ 'architecture.yaml': text }), 'architecture.yaml'));

  it('changes severities and adds exceptions', () => {
    const { rules, exceptions } = load(`
preset: fsd
rules:
  public-api: warn
  file-cycles: off
exceptions:
  - rule: slice-isolation
    from: ./src/entities/user/
    reason: Old code
`);
    const severity = (id: string) => rules.find((rule) => rule.id === id)?.severity;
    expect(severity('public-api')).toBe('warn');
    expect(severity('file-cycles')).toBe('off');
    expect(severity('layer-direction')).toBe('error');
    expect(exceptions).toEqual([
      { rule: 'slice-isolation', from: 'src/entities/user', reason: 'Old code' },
    ]);
  });

  it('falls back to FSD without the file and with an empty one', () => {
    expect(loadConfig('no-such-file').rules).toEqual(fsdPreset.rules);
    expect(load('# nothing yet\n').rules).toEqual(fsdPreset.rules);
  });

  it.each([
    ['preset: ddd', /preset: немає набору «ddd», є: fsd/],
    ['rules: { public-api: fatal }', /rules\.public-api: дозволено лише error, warn, off/],
    ['rules: { typo: off }', /rules\.typo: немає правила «typo»/],
    ['rule: {}', /невідомі поля: rule/],
    ['exceptions: [{ rule: public-api, from: src }]', /exceptions\.0\.reason: обов'язкове поле/],
    ['exceptions: [{ rule: public-api, from: src, reason: " " }]', /reason: не може бути порожнім/],
    ['exceptions: [{ rule: public-api, reason: so }]', /exceptions\.0: вкажи from, to або обидва/],
    ['exceptions: [{ rule: nope, from: src, reason: so }]', /exceptions\.0\.rule: немає правила/],
    ['exceptions: 5', /exceptions: очікується список/],
    ['rules: [', /Помилки в architecture\.yaml/],
  ])('explains what is wrong in %s', (text, message) => {
    expect(() => load(text)).toThrow(message);
  });
});
