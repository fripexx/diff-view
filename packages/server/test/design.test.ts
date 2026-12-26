import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Operation } from '@archview/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BASE, createShelf, HEAD } from '../../../fixtures/shelf.js';
import { createApp } from '../src/http/app.js';
import type {
  DraftAction,
  DraftData,
  PlanComparison,
  PlanData,
  PlanList,
  ReviewData,
  Targets,
} from '../src/index.js';

const HOST = '127.0.0.1:4400';
let folder: string;
let shelf: string;
let cache: string;
let app: ReturnType<typeof createApp>;

/** Another server for the same project, as after a restart or in another process. */
const start = (head = HEAD, base = BASE) =>
  createApp({ path: shelf, base, head, cacheFolder: cache, port: () => 4400 });
const get = async <T>(path: string, from = app): Promise<T> =>
  (await from.request(path, { headers: { host: HOST } })).json() as Promise<T>;
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { host: HOST, origin: `http://${HOST}`, ...headers },
  });
const act = async (action: DraftAction): Promise<DraftData> => {
  const response = await post('/api/draft', action);
  const body = (await response.json()) as DraftData & { error?: string };
  if (!response.ok) throw new Error(body.error);
  return body;
};
const apply = (...operations: Operation[]) => act({ type: 'apply', operations });
const newProblems = ({ review }: DraftData): string[] =>
  review.review.violations.current
    .filter((item) => item.status === 'new')
    .map((item) => item.violation.rule);
const git = (...args: string[]) => execFileSync('git', ['-C', shelf, ...args], { encoding: 'utf8' });

const WISHLIST: Operation[] = [
  { type: 'add-module', module: 'entities/wish', about: 'Книжка: "потім"' },
  { type: 'add-link', from: 'entities/wish', to: 'shared/api' },
  { type: 'add-module', module: 'features/add-to-wishlist' },
  { type: 'add-link', from: 'features/add-to-wishlist', to: 'entities/wish' },
];

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'archview-design-'));
  shelf = join(folder, 'shelf');
  createShelf(shelf);
}, 60_000);
afterAll(() => rmSync(folder, { recursive: true, force: true }));
beforeEach(() => {
  cache = mkdtempSync(join(folder, 'cache-'));
  app = start();
});

describe('draft', () => {
  it('starts as main without changes', async () => {
    const draft = await get<DraftData>('/api/draft');
    expect(draft).toMatchObject({ operations: [], canUndo: false, canRedo: false, savedAs: null });
    expect(draft.review.review.diff.nodes).toEqual([]);
    expect(newProblems(draft)).toEqual([]);
  });

  it('shows a broken rule at once', async () => {
    expect(newProblems(await apply(...WISHLIST))).toEqual([]);
    const broken = await apply({
      type: 'add-link',
      from: 'entities/wish',
      to: 'features/add-to-wishlist',
    });
    expect(newProblems(broken)).toEqual(['layer-direction', 'slice-cycles']);
    expect(newProblems(await act({ type: 'undo' }))).toEqual([]);
  });

  it('undoes and redoes a group of steps at once', async () => {
    await apply(...WISHLIST);
    expect(await act({ type: 'undo' })).toMatchObject({ operations: [], canRedo: true });
    expect((await act({ type: 'redo' })).operations).toEqual(WISHLIST);
    expect((await act({ type: 'clear' })).operations).toEqual([]);
    expect((await act({ type: 'undo' })).operations).toEqual(WISHLIST);
  });

  it('applies all steps or none', async () => {
    await expect(
      apply(WISHLIST[0]!, { type: 'add-link', from: 'entities/wish', to: 'features/nope' }),
    ).rejects.toThrow('У чернетці немає модуля features/nope');
    expect((await get<DraftData>('/api/draft')).operations).toEqual([]);
  });

  it('survives a restart and stays out of the project', async () => {
    await apply(...WISHLIST);
    expect((await get<DraftData>('/api/draft', start())).operations).toEqual(WISHLIST);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('keeps an unreadable file instead of overwriting it', async () => {
    await apply(...WISHLIST);
    const [name] = readdirSync(join(cache, 'designs'));
    const home = join(cache, 'designs', name!);
    writeFileSync(join(home, 'draft.json'), '{ broken');
    expect((await get<DraftData>('/api/draft', start())).operations).toEqual([]);
    const broken = readdirSync(home).find((file) => file.includes('broken'));
    expect(readFileSync(join(home, broken!), 'utf8')).toBe('{ broken');
  });

  it('says where a module may lead', async () => {
    const targets = await get<Targets>('/api/draft/targets?module=entities/new');
    const of = (module: string) =>
      targets.find((item) => item.module === module)?.breaks.map((rule) => rule.id);
    expect(of('shared/api')).toEqual([]);
    expect(of('entities/book')).toEqual(['slice-isolation']);
    expect(of('app')).toEqual(['layer-direction']);
    // It was only a question.
    expect((await get<DraftData>('/api/draft')).operations).toEqual([]);
  });

  it('gives code of files that the draft leaves alone', async () => {
    const { review } = await get<DraftData>('/api/draft');
    const file = review.review.diff.head.nodes.find((node) => node.kind === 'file');
    const code = await get<{ head: { text: string } }>(
      `/api/reviews/${review.id}/file?path=${file?.path}`,
    );
    expect(code.head.text.length).toBeGreaterThan(0);
  });

  it('tells about changes made by others', async () => {
    const other = start();
    const response = await other.request('/api/events', { headers: { host: HOST } });
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader.read()).value).toContain('event: alive');
    // The page asks for the draft after it has connected.
    await get('/api/draft', other);
    const { revision } = await apply(...WISHLIST);
    let text = '';
    while (!text.includes(`data: ${revision}`)) text += (await reader.read()).value;
    expect(text).toContain('event: draft');
    await reader.cancel();
  });

  it.each([
    ['another site', { origin: 'https://evil.example' }],
    ['a page without an origin', { origin: '' }],
  ])('refuses changes from %s', async (_, headers) => {
    expect((await post('/api/draft', { type: 'undo' }, headers)).status).toBe(403);
  });

  it('refuses actions that it does not know', async () => {
    expect((await post('/api/draft', { type: 'run' })).status).toBe(400);
  });
});

describe('new project', () => {
  it('starts with a skeleton and has a draft of its own', async () => {
    await apply(...WISHLIST);
    const fresh = await act({ type: 'open', base: { type: 'new', preset: 'hexagonal' } });
    expect(fresh.operations[0]).toEqual({ type: 'add-module', module: 'main' });
    expect(fresh.review.layers).toEqual(['main', 'adapters', 'ports', 'domain']);
    expect(
      newProblems(await apply({ type: 'add-link', from: 'domain/model', to: 'ports/repository' })),
    ).toEqual(['layer-direction']);
    const back = await act({ type: 'open', base: { type: 'project' } });
    expect(back.operations).toEqual(WISHLIST);
  });

  it('takes own layers', async () => {
    const base = { type: 'new', preset: 'custom', layers: ['api', 'services'] } as const;
    const { review } = await act({ type: 'open', base: { ...base, layers: [...base.layers] } });
    expect(review.layers).toEqual(['main', 'api', 'services']);
    await expect(
      act({ type: 'open', base: { type: 'new', preset: 'custom', layers: ['../x'] } }),
    ).rejects.toThrow('../x');
  });

  it('has a plan that opens as the same draft', async () => {
    await act({ type: 'open', base: { type: 'new', preset: 'custom', layers: ['api', 'data'] } });
    const { operations } = await apply({ type: 'add-module', module: 'data/db' });
    const { number, text } = (await (await post('/api/plans', {})).json()) as PlanData;
    await act({ type: 'clear' });
    await act({ type: 'open', base: { type: 'project' } });
    const again = await act({ type: 'open-plan', plan: number });
    expect(again).toMatchObject({ operations, savedAs: number });
    expect(text).toContain('preset: custom');
  });
});

describe('plan', () => {
  it('opens as the same draft, from the list and from a file', async () => {
    const { revision } = await apply(...WISHLIST);
    const saved = (await (await post('/api/plans', {})).json()) as PlanData;
    expect(saved).toMatchObject({ number: 1, changes: 4 });
    expect(readFileSync(saved.file, 'utf8')).toBe(saved.text);
    expect(await get<DraftData>('/api/draft')).toMatchObject({ savedAs: 1, revision });

    await act({ type: 'clear' });
    const again = await act({ type: 'open-plan', plan: 1 });
    expect(new Set(again.operations)).toEqual(new Set(WISHLIST));
    expect(again.savedAs).toBe(1);
    await act({ type: 'clear' });
    expect((await act({ type: 'import-plan', text: saved.text })).savedAs).toBe(1);
  });

  it('gets the next number only when something has changed', async () => {
    const save = async () => ((await (await post('/api/plans', {})).json()) as PlanData).number;
    await apply(...WISHLIST);
    expect([await save(), await save()]).toEqual([1, 1]);
    await apply({ type: 'describe', module: 'entities/book', about: 'Книжка' });
    expect(await save()).toBe(2);
    expect((await get<PlanList>('/api/plans')).plans.map((plan) => plan.number)).toEqual([1, 2]);
  });

  it('is refused when it is empty or broken', async () => {
    expect((await post('/api/plans', {})).status).toBe(400);
    await expect(act({ type: 'import-plan', text: 'version: 1' })).rejects.toThrow(
      "number: обов'язкове поле",
    );
    await expect(act({ type: 'open-plan', plan: 7 })).rejects.toThrow('Немає плану №7');
  });

  it('is compared with what a branch has done', async () => {
    const review = await get<ReviewData>('/api/review');
    const { nodes, edges } = review.review.diff;
    const nameOf = (id: string) => id.replace(/^\w+:src\//, '').replace(/^app\/.*/, 'app');
    const isModule = (node: (typeof nodes)[number]) => node.kind === 'slice';
    const added = nodes.filter((node) => isModule(node) && !node.before);
    const module = nameOf(added[0]!.id);
    const link = edges.modules.find(
      (edge) => edge.status === 'added' && nameOf(edge.from) === module,
    )!;
    await apply(
      { type: 'add-module', module },
      { type: 'add-link', from: module, to: nameOf(link.to) },
      { type: 'add-module', module: 'features/never-built' },
    );
    const { number } = (await (await post('/api/plans', {})).json()) as PlanData;
    const result = await get<PlanComparison>(`/api/reviews/${review.id}/plan?number=${number}`);
    expect(result.done).toEqual([
      { type: 'add-module', module },
      { type: 'add-link', from: module, to: nameOf(link.to) },
    ]);
    expect(result.missing).toEqual([{ type: 'add-module', module: 'features/never-built' }]);
    expect(result.extra.length).toBeGreaterThan(0);
  });

  it('moves with main and says what is done there already', async () => {
    git('branch', 'trunk', BASE);
    app = start(HEAD, 'trunk');
    const review = await get<ReviewData>('/api/review');
    const built = review.review.diff.nodes.find((node) => node.kind === 'slice' && !node.before)!;
    const done: Operation = { type: 'add-module', module: built.id.replace('slice:src/', '') };
    await apply(done, WISHLIST[0]!);
    git('branch', '-f', 'trunk', HEAD);
    const moved = await get<DraftData>('/api/draft');
    expect(moved.operations).toEqual([WISHLIST[0]]);
    expect(moved.dropped).toEqual([done]);
    git('branch', '-D', 'trunk');
  });
});
