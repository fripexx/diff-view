import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { review } from '@archview/analyzer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BASE, createShelf, HEAD } from '../../../fixtures/shelf.js';
import { createApp } from '../src/http/app.js';
import type { BranchList, FileData, ReviewData, Steps } from '../src/index.js';

const PORT = 4400;
const HOST = `127.0.0.1:${PORT}`;
let folder: string;
let app: ReturnType<typeof createApp>;
let data: ReviewData;

const get = (path: string, headers: Record<string, string> = {}) =>
  app.request(path, { headers: { host: HOST, ...headers } });
const read = async <T>(path: string): Promise<T> => (await get(path)).json() as Promise<T>;
const readFile = (path: string) =>
  get(`/api/reviews/${data.id}/file?path=${encodeURIComponent(path)}`);

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'archview-http-'));
  createShelf(join(folder, 'shelf'));
  // Not in any commit, so it must stay invisible.
  writeFileSync(join(folder, 'shelf', '.env'), 'SECRET=1');
  app = createApp({
    path: join(folder, 'shelf'),
    base: BASE,
    head: HEAD,
    cacheFolder: join(folder, 'cache'),
    webFolder: join(folder, 'no-web'),
    port: () => PORT,
  });
  data = await read<ReviewData>('/api/review');
}, 60_000);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('who may ask', () => {
  it.each([
    ['another host that points here', { host: `evil.example:${PORT}` }],
    ['another port', { host: '127.0.0.1:1' }],
    ['a page of another site', { origin: 'https://evil.example' }],
    ['a request marked as cross-site', { 'sec-fetch-site': 'cross-site' }],
  ])('refuses %s', async (_, headers) => {
    expect((await get('/api/project', headers)).status).toBe(403);
  });

  it('answers its own page', async () => {
    const response = await get('/api/project', { origin: `http://${HOST}`, 'sec-fetch-site': 'same-origin' });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
  });
});

describe('review', () => {
  it('is the same as in archview diff', () => {
    const own = review(join(folder, 'shelf'), {
      base: BASE,
      head: HEAD,
      cacheFolder: join(folder, 'cache'),
    });
    expect(data.review).toEqual(own);
  });

  it('lists branches', async () => {
    const { branches } = await read<BranchList>('/api/branches');
    expect(branches.map(({ name, merged }) => [name, merged])).toEqual(
      expect.arrayContaining([
        [HEAD, false],
        [BASE, true],
      ]),
    );
  });

  it('names a branch that does not exist', async () => {
    const response = await get('/api/review?head=nope');
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain('nope');
  });

  it('ends its steps in the state of head', async () => {
    const steps = await read<Steps>(`/api/reviews/${data.id}/steps`);
    expect(steps.map((step) => step.subject)).toEqual(data.commits.map((item) => item.subject));
    const last = Object.entries(steps.at(-1)?.nodes ?? {}).map(([id, node]) => [id, node.status]);
    expect(Object.fromEntries(last)).toEqual(
      Object.fromEntries(
        [...data.review.diff.nodes, ...data.review.diff.elements].map(({ id, status }) => [id, status]),
      ),
    );
  });
});

describe('files', () => {
  it('gives both versions, imports and the difference', async () => {
    const changed = data.review.diff.nodes.find(
      (node) => node.kind === 'file' && node.status === 'changed',
    );
    const file = (await (await readFile(changed?.after?.path ?? '')).json()) as FileData;
    const side = (skip: string): string =>
      file.lines.filter((line) => line.type !== skip).map((line) => line.text).join('\n');
    expect(side('added')).toBe(file.base?.text.trimEnd());
    expect(side('removed')).toBe(file.head?.text.trimEnd());
    expect(file.lines.some((line) => line.type !== 'same')).toBe(true);
  });

  it.each([
    '.env',
    '../cache',
    'package.json',
    '.git/config',
    'src/../.env',
    'C:/Windows/win.ini',
    '/etc/passwd',
    '',
  ])('refuses %j', async (path) => {
    expect((await readFile(path)).status).toBe(404);
  });

  it('refuses reviews that were not opened', async () => {
    expect((await get('/api/reviews/a-b/file?path=package.json')).status).toBe(404);
    expect((await get('/api/reviews/a-b/steps')).status).toBe(404);
  });
});
