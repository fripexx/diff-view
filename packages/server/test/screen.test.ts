import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BASE, createShelf, HEAD } from '../../../fixtures/shelf.js';
import { startServer, type RunningServer } from '../src/http/serve.js';
import type { DraftData } from '../src/index.js';
import { projectKey, showOnScreen } from '../src/screen/remote.js';
import { addressOf } from '../src/screen/view.js';

let folder: string;
let shelf: string;
let cacheFolder: string;
let server: RunningServer;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'archview-screen-'));
  shelf = join(folder, 'shelf');
  createShelf(shelf);
  cacheFolder = join(folder, 'cache');
  server = await startServer({ path: shelf, base: BASE, head: HEAD, cacheFolder }, 0);
}, 60_000);
afterAll(async () => {
  await server.close();
  rmSync(folder, { recursive: true, force: true });
});

const show = (view: Parameters<typeof showOnScreen>[1], path = shelf) =>
  showOnScreen({ path, cacheFolder }, view);

/** An open page: `next` waits for an event of a kind. */
async function openPage() {
  const stop = new AbortController();
  const response = await fetch(`${server.url}api/events`, { signal: stop.signal });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  const next = async (event: string): Promise<string> => {
    for (;;) {
      const found = new RegExp(`event: ${event}\\ndata: (.*)\\n\\n`).exec(text);
      if (found) {
        text = text.replace(found[0], '');
        return found[1]!;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('The connection is closed');
      text += value;
    }
  };
  await next('alive');
  return { next, close: () => stop.abort() };
}

const readDraft = async (): Promise<DraftData> =>
  (await fetch(`${server.url}api/draft`)).json() as Promise<DraftData>;

describe('screen', () => {
  it('gives an address when no page is open', async () => {
    const { screens, address } = await show({ view: '2d', module: 'entities/book' });
    expect(screens).toBe(0);
    expect(address).toBe(`${server.url}?view=2d&module=entities%2Fbook`);
  });

  it('tells every open page and leaves the draft alone', async () => {
    const before = await readDraft();
    const pages = [await openPage(), await openPage()];
    const view = { view: '2d', mode: 'design', links: 'all', module: null } as const;
    expect((await show(view)).screens).toBe(2);
    for (const page of pages) {
      expect(JSON.parse(await page.next('screen'))).toEqual(view);
      page.close();
    }
    const after = await readDraft();
    expect([after.revision, after.operations]).toEqual([before.revision, before.operations]);
  });

  it('knows modules of the branch, of the base and of the draft', async () => {
    await show({ module: 'entities/reservation' });
    await show({ module: 'features/request-book' });
    await show({ file: 'src/entities/book/index.ts' });
    await expect(show({ module: 'entities/wish' })).rejects.toThrow('entities/wish');
    await expect(show({ file: '../.env' })).rejects.toThrow('../.env');

    const page = await openPage();
    await fetch(`${server.url}api/draft`, {
      method: 'POST',
      headers: { Origin: server.url.slice(0, -1) },
      body: JSON.stringify({
        type: 'apply',
        operations: [{ type: 'add-module', module: 'entities/wish' }],
      }),
    });
    // The same connection tells about the draft.
    expect(Number(await page.next('draft'))).toBe((await readDraft()).revision);
    await show({ module: 'entities/wish' });
    page.close();
  });

  it('knows old and new names of the views', async () => {
    for (const view of ['tree', 'floors', 'scheme', '2d', '3d'] as const) {
      expect(await show({ view })).toMatchObject({ screens: 0 });
    }
  });

  it('knows directions and weight of the scheme and refuses others', async () => {
    for (const direction of ['right', 'left', 'down', 'up'] as const) {
      const { address } = await show({ view: 'scheme', direction });
      expect(address).toBe(`${server.url}?view=scheme&direction=${direction}`);
    }
    await expect(show({ direction: 'aside' as 'up' })).rejects.toThrow();
    const { address } = await show({ view: 'scheme', weight: 'on' });
    expect(address).toBe(`${server.url}?view=scheme&weight=on`);
    await expect(show({ weight: 'heavy' as 'on' })).rejects.toThrow();
  });

  it('refuses another project, another site and unknown wishes', async () => {
    const ask = (body: unknown, origin = server.url.slice(0, -1)) =>
      fetch(`${server.url}api/screen`, {
        method: 'POST',
        headers: { Origin: origin },
        body: JSON.stringify(body),
      });
    const project = projectKey(shelf);
    const view = { view: '2d' };
    expect((await ask({ project, view })).status).toBe(200);
    expect((await ask({ project, view }, 'https://evil.example')).status).toBe(403);
    expect((await ask({ project: 'other', view })).status).toBe(409);
    expect((await ask({ project, view: {} })).status).toBe(400);
    expect((await ask({ project, view: { undo: true } })).status).toBe(400);
  });

  it('names a project the same for every way to write its path', () => {
    expect(projectKey(relative(process.cwd(), shelf))).toBe(projectKey(realpathSync(shelf)));
  });

  it('is not found after the server has stopped', async () => {
    const own = join(folder, 'own-cache');
    const other = await startServer({ path: shelf, base: BASE, head: HEAD, cacheFolder: own }, 0);
    expect((await showOnScreen({ path: shelf, cacheFolder: own }, { view: '3d' })).screens).toBe(0);
    await other.close();
    await expect(
      showOnScreen({ path: shelf, cacheFolder: own }, { view: '3d' }),
    ).rejects.toThrow('Екран не запущено');
  });

  it('leaves out of the address what was not asked for', () => {
    const address = addressOf('http://127.0.0.1:1/', { mode: 'design', module: null });
    expect(address).toBe('http://127.0.0.1:1/?mode=design');
  });
});
