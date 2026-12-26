import { describe, expect, it } from 'vitest';
import {
  detectMoves,
  diffGraphs,
  diffViolations,
  graphDiffSchema,
  type EdgeChange,
  type Graph,
  type Rename,
  type Violation,
} from '../src/index.js';
import { graphOf } from './draft.js';

const diff = (base: Graph, head: Graph, renames: Rename[] = []) =>
  graphDiffSchema.parse(diffGraphs(base, head, detectMoves(base, head, renames)));
const statuses = (result: ReturnType<typeof diff>) =>
  Object.fromEntries(result.nodes.map((node) => [node.id, node.status]));
const edges = (changes: EdgeChange[]) =>
  changes.map(({ from, to, status, before, after }) => [
    from,
    to,
    status,
    before?.imports ?? 0,
    after?.imports ?? 0,
  ]);
const rename = (from: string, to: string, similarity = 1): Rename => ({ from, to, similarity });

describe('diffGraphs', () => {
  it('finds nothing between equal graphs', () => {
    const graph = graphOf({ 'a/x/f': { imports: ['a/y/f'] }, 'a/y/f': 'y' });
    const result = diff(graph, graph);
    expect(result.nodes).toEqual([]);
    expect(Object.values(result.edges).flat()).toEqual([]);
  });

  it('reports added, removed and edited files, and passes the change up', () => {
    const result = diff(
      graphOf({ 'a/x/f': 'one', 'a/x/gone': 'g', 'a/y/f': 'y', 'b/z/f': 'z' }),
      graphOf({ 'a/x/f': 'two', 'a/x/new': 'n', 'a/y/f': 'y', 'b/z/f': 'z' }),
    );
    expect(statuses(result)).toEqual({
      'layer:a': 'changed',
      'slice:a/x': 'changed',
      // The number of lines is the same, only the content differs.
      'file:a/x/f': 'changed',
      'file:a/x/gone': 'removed',
      'file:a/x/new': 'added',
    });
    expect(result.size.before).toEqual(result.size.after);
  });

  it('reports added and recounted edges at every level', () => {
    const others = { 'b/y/f': '', 'b/z/f': '' };
    const result = diff(
      graphOf({ 'a/x/ui/f': { imports: ['b/y/f', 'b/y/f'] }, ...others }),
      graphOf({ 'a/x/ui/f': { imports: ['b/y/f', 'b/z/f'] }, ...others }),
    );
    expect(edges(result.edges.files)).toEqual([
      ['file:a/x/ui/f', 'file:b/y/f', 'changed', 2, 1],
      ['file:a/x/ui/f', 'file:b/z/f', 'added', 0, 1],
    ]);
    expect(edges(result.edges.segments)).toEqual([
      ['segment:a/x/ui', 'slice:b/y', 'changed', 2, 1],
      ['segment:a/x/ui', 'slice:b/z', 'added', 0, 1],
    ]);
    expect(edges(result.edges.modules)[0]).toEqual(['slice:a/x', 'slice:b/y', 'changed', 2, 1]);
    // Two imports before, two after: nothing changed between the layers.
    expect(result.edges.layers).toEqual([]);
  });

  it('reports removed edges, also those of a removed file', () => {
    const result = diff(
      graphOf({
        'a/x/f': { imports: ['b/y/f'] },
        'a/x/gone': { imports: ['b/y/f'] },
        'b/y/f': '',
      }),
      graphOf({ 'a/x/f': '', 'b/y/f': '' }),
    );
    expect(edges(result.edges.files)).toEqual([
      ['file:a/x/f', 'file:b/y/f', 'removed', 1, 0],
      ['file:a/x/gone', 'file:b/y/f', 'removed', 1, 0],
    ]);
    expect(edges(result.edges.layers)).toEqual([['layer:a', 'layer:b', 'removed', 2, 0]]);
  });

  it('notices an import that became type-only', () => {
    const base = graphOf({ 'a/x/f': { imports: ['a/x/g'] }, 'a/x/g': '' });
    const head = graphOf({ 'a/x/f': { imports: ['type:a/x/g'] }, 'a/x/g': '' });
    expect(diff(base, head).edges.files).toMatchObject([
      { status: 'changed', before: { typeImports: 0 }, after: { typeImports: 1 } },
    ]);
  });

  it('follows a moved slice instead of removing and adding it', () => {
    const result = diff(
      graphOf({
        'a/old/ui/f': { imports: ['a/old/ui/g'] },
        'a/old/ui/g': 'g',
        'b/user/f': { imports: ['a/old/ui/f'] },
      }),
      graphOf({
        'a/new/ui/f': { imports: ['a/new/ui/g'] },
        'a/new/ui/g': 'g2',
        'b/user/f': { imports: ['a/new/ui/f'] },
      }),
      [rename('a/old/ui/f', 'a/new/ui/f'), rename('a/old/ui/g', 'a/new/ui/g', 0.8)],
    );
    expect(statuses(result)).toEqual({
      'layer:a': 'changed',
      'slice:a/new': 'moved',
      'segment:a/new/ui': 'moved',
      'file:a/new/ui/f': 'moved',
      'file:a/new/ui/g': 'moved',
    });
    expect(result.nodes.find((node) => node.id === 'file:a/new/ui/g')).toMatchObject({
      similarity: 0.8,
      contentChanged: true,
      before: { path: 'a/old/ui/g' },
    });
    expect(result.nodes.find((node) => node.id === 'file:a/new/ui/f')?.contentChanged).toBe(false);
    expect(Object.values(result.edges).flat()).toEqual([]);
    expect(result.head.nodes.find((node) => node.id === 'slice:a/new')?.movedFrom).toBe(
      'slice:a/old',
    );
  });

  it('needs more than half of the files to call a slice moved', () => {
    const base = graphOf({ 'a/old/1': '1', 'a/old/2': '2', 'a/old/3': '3', 'a/old/4': '4' });
    const head = graphOf({ 'a/new/1': '1', 'a/new/2': '2', 'a/new/3': '3', 'a/new/n': 'n' });
    const all = [1, 2, 3].map((name) => rename(`a/old/${name}`, `a/new/${name}`));
    expect(statuses(diff(base, head, all))['slice:a/new']).toBe('moved');
    expect(statuses(diff(base, head, all.slice(0, 2)))).toMatchObject({
      'slice:a/new': 'added',
      'slice:a/old': 'removed',
    });
  });

  it('does not call it a move when the old slice stays or the new one was there before', () => {
    const base = { 'a/old/1': '1', 'a/old/2': '2', 'a/old/3': '3' };
    const arrived = { 'a/new/1': '1', 'a/new/2': '2' };
    const own = { 'a/new/own': 'own' };
    const moved = [rename('a/old/1', 'a/new/1'), rename('a/old/2', 'a/new/2')];

    const stays = diff(graphOf(base), graphOf({ ...arrived, 'a/old/3': '3' }), moved);
    expect(statuses(stays)).toMatchObject({ 'slice:a/old': 'changed', 'slice:a/new': 'added' });
    const merged = diff(graphOf({ ...base, ...own }), graphOf({ ...arrived, ...own }), moved);
    expect(statuses(merged)).toMatchObject({ 'slice:a/old': 'removed', 'slice:a/new': 'changed' });
  });
});

describe('diffViolations', () => {
  const violation = (from: string, to: string): Violation => ({
    type: 'import',
    rule: 'r',
    severity: 'error',
    from,
    to,
    imports: 1,
    typeOnly: false,
  });
  const cycle = (...members: string[]): Violation => ({
    type: 'cycle',
    rule: 'c',
    severity: 'warn',
    members,
    path: members,
  });
  const move = { from: 'old', to: 'new', similarity: 1, guess: true } as const;

  it('tells new, old and fixed violations apart, also after a move', () => {
    const result = diffViolations(
      [violation('old', 'x'), violation('a', 'gone')],
      [violation('new', 'x'), violation('new', 'y')],
      [move],
    );
    expect(result.current.map((item) => item.status)).toEqual(['existing', 'new']);
    expect(result.resolved).toMatchObject([{ from: 'a', to: 'gone' }]);
  });

  it('treats a cycle that grew as new and one that shrank as old', () => {
    const status = (base: Violation, head: Violation) =>
      diffViolations([base], [head], [move]).current[0]?.status;
    expect(status(cycle('a', 'b'), cycle('a', 'b', 'c'))).toBe('new');
    expect(status(cycle('a', 'b', 'c'), cycle('a', 'b'))).toBe('existing');
    expect(status(cycle('a', 'old'), cycle('a', 'new'))).toBe('existing');
  });
});
