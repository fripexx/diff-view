import { describe, expect, it } from 'vitest';
import { parseImports } from '../src/imports.js';

const parse = (source: string, path = 'a.ts') =>
  parseImports(path, source).imports.map(({ specifier, typeOnly, dynamic }) => [
    specifier,
    ...(typeOnly ? ['type'] : []),
    ...(dynamic ? ['dynamic'] : []),
  ]);

describe('parseImports', () => {
  it('reads static imports and re-exports', () => {
    expect(
      parse(`
        import a from './a';
        import * as b from './b';
        import './c';
        export { d } from './d';
        export * from './e';
        export * as f from './f';
        export const local = 1;
      `),
    ).toEqual([['./a'], ['./b'], ['./c'], ['./d'], ['./e'], ['./f']]);
  });

  it('marks an import as type-only when nothing of it is left at run time', () => {
    expect(
      parse(`
        import type { A } from './a';
        import { type B, type C } from './b';
        import { type D, e } from './c';
        import f, { type G } from './d';
        import {} from './e';
        export type { H } from './f';
        export { type I } from './g';
        export type * from './h';
        let j: import('./i').J;
        let k: typeof import('./j');
      `),
    ).toEqual([
      ['./a', 'type'],
      ['./b', 'type'],
      ['./c'],
      ['./d'],
      ['./e'],
      ['./f', 'type'],
      ['./g', 'type'],
      ['./h', 'type'],
      ['./i', 'type'],
      ['./j', 'type'],
    ]);
  });

  it('finds nested import() and require()', () => {
    expect(
      parse(`
        const load = () => import('./a');
        function f() { if (x) { return require('./b').default; } }
        const c = import(\`./c\`);
        import d = require('./d');
        other.require('./no');
        const text = "require('./no')"; // import('./no')
      `),
    ).toEqual([['./a', 'dynamic'], ['./b'], ['./c', 'dynamic'], ['./d']]);
  });

  it('keeps computed paths as unknown', () => {
    const { imports } = parseImports('a.ts', 'const a = 1;\nimport(`./locale/${name}`);');
    expect(imports).toMatchObject([{ specifier: null, text: '`./locale/${name}`', line: 2 }]);
  });

  it('reads JSX in .tsx and .js, and generics in .ts', () => {
    expect(parse(`import A from './a'; const x = <A />;`, 'a.tsx')).toEqual([['./a']]);
    expect(parse(`import A from './a'; const x = <A />;`, 'a.js')).toEqual([['./a']]);
    expect(parse(`import A from './a'; const x = <T>(y: T) => y;`, 'a.ts')).toEqual([['./a']]);
  });

  it('counts non-blank lines and reports syntax errors', () => {
    expect(parseImports('a.ts', 'a;\r\n\r\n  \r\n// b\r\nc;\r\n').loc).toBe(3);
    expect(parseImports('a.ts', 'const = ;').errors).not.toEqual([]);
  });
});
