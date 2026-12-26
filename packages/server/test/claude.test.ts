import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { BASE, createShelf, HEAD } from '../../../fixtures/shelf.js';
import { checkEdit, toHookOutput } from '../src/claude/hook.js';
import { createMcpServer } from '../src/claude/mcp.js';
import { claudeSettings } from '../src/claude/settings.js';
import { openProject } from '../src/project.js';

let folder: string;
let shelf: string;
let cache: string;

const git = (...args: string[]) => execFileSync('git', ['-C', shelf, ...args], { encoding: 'utf8' });
const write = (path: string, text: string): void => {
  mkdirSync(dirname(join(shelf, path)), { recursive: true });
  writeFileSync(join(shelf, path), text);
};
const append = (path: string, text: string): void =>
  write(path, `${text}\n${readFileSync(join(shelf, path), 'utf8')}`);

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'archview-claude-'));
  shelf = join(folder, 'shelf');
  createShelf(shelf);
  cache = join(folder, 'cache');
}, 60_000);
afterAll(() => rmSync(folder, { recursive: true, force: true }));
beforeEach(() => {
  git('checkout', '-q', '-f', BASE);
  git('clean', '-fdq');
});

const edit = (path: string) =>
  checkEdit(
    { cwd: shelf, tool_name: 'Edit', tool_input: { file_path: join(shelf, path) } },
    { path: shelf, base: BASE, cacheFolder: cache },
  );

describe('hook', () => {
  it('tells about a new violation and is silent when it is fixed', () => {
    const path = 'src/entities/book/index.ts';
    append(path, "import '@/pages/home';");
    const reason = edit(path);
    expect(reason).toContain('layer-direction: src/entities/book/index.ts -> src/pages/home/index');
    expect(JSON.parse(toHookOutput(reason!))).toEqual({ decision: 'block', reason });
    git('checkout', '-q', '--', path);
    expect(edit(path)).toBeNull();
  });

  it('knows files that git does not track yet', () => {
    write('src/entities/fresh/index.ts', "import '@/entities/book';\n");
    expect(edit('src/entities/fresh/index.ts')).toContain('slice-isolation');
  });

  it('does not repeat what the base branch has already', () => {
    const { reviews } = openProject({ path: shelf, base: BASE, cacheFolder: cache });
    const old = reviews.review(BASE, BASE).review.violations.current.find(
      ({ violation }) => violation.type === 'import' && violation.from.startsWith('file:'),
    )?.violation;
    if (old?.type !== 'import') throw new Error('The fixture has no old violation');
    const path = old.from.replace('file:', '');
    append(path, '// touched');
    expect(edit(path)).toBeNull();
  });

  it('does not blame one file for another', () => {
    append('src/entities/book/index.ts', "import '@/pages/home';");
    write('src/shared/lib/quiet.ts', 'export const quiet = 1;\n');
    expect(edit('src/shared/lib/quiet.ts')).toBeNull();
  });

  it.each(['README.md', 'src/entities/book/book.test.ts', '../elsewhere.ts', 'src/none.ts'])(
    'ignores %s',
    (path) => {
      expect(edit(path)).toBeNull();
    },
  );
});

describe('settings', () => {
  it('start this tool for the given project', () => {
    const { mcp, hooks } = claudeSettings(shelf, 'develop');
    const { command, args } = mcp.mcpServers.archview;
    expect(command).toBe('node');
    expect(args.slice(1)).toEqual(['mcp', shelf, '--base', 'develop']);
    expect(hooks.hooks.PostToolUse[0]?.matcher).toBe('Edit|Write');
  });
});

describe('tools', () => {
  let client: Client;
  const call = async (name: string, input: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: input });
    const [first] = result.content as { type: string; text: string }[];
    return { text: first?.text ?? '', isError: result.isError === true };
  };
  const ask = async (name: string, input: Record<string, unknown> = {}) => {
    const { text, isError } = await call(name, input);
    if (isError) throw new Error(text);
    return parse(text);
  };

  beforeEach(async () => {
    const own = mkdtempSync(join(folder, 'cache-'));
    const server = createMcpServer({ path: shelf, base: BASE, cacheFolder: own });
    cache = own;
    client = new Client({ name: 'test', version: '1' });
    const [here, there] = InMemoryTransport.createLinkedPair();
    await server.connect(there);
    await client.connect(here);
  });

  it('are few and say which of them change something', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      ...['get_architecture', 'get_module', 'get_changes', 'get_dead_ends', 'get_file_changes'],
      ...['get_draft', 'change_draft', 'get_plan', 'check'],
      'show_on_screen',
    ]);
    const changing = tools.filter((tool) => tool.annotations?.readOnlyHint !== true);
    expect(changing.map((tool) => tool.name)).toEqual(['change_draft', 'show_on_screen']);
    expect(client.getInstructions()?.length).toBeLessThan(4096);
  });

  it('describe the architecture and one module', async () => {
    const all = await ask('get_architecture');
    expect(Object.keys(all.layers)).toContain('entities');
    expect(all.rules.join()).toContain('layer-direction');
    const one = await ask('get_architecture', { layer: 'entities' });
    expect(Object.keys(one.layers)).toEqual(['entities']);
    const book = await ask('get_module', { module: 'entities/book' });
    expect(Object.keys(book.used_by).length).toBeGreaterThan(0);
    expect(await call('get_module', { module: 'entities/none' })).toMatchObject({ isError: true });
  });

  it('tell exactly what is used from the shared layer', async () => {
    write('src/shared/ui/Sign/index.ts', 'export const Sign = 1;\n');
    write('src/shared/ui/Sign/README.md', '# Sign\n\nВивіска.\n');
    write('src/pages/fresh/index.ts', "import { Sign } from '@/shared/ui/Sign';\n");
    write('src/pages/fresh/README.md', '# fresh\n\nНова сторінка.\n');
    const page = await ask('get_module', { module: 'pages/fresh' });
    expect(page).toMatchObject({ about: 'Нова сторінка.', uses_elements: ['shared/ui/Sign (Sign)'] });
    // Links between modules are told as before.
    expect(Object.keys(page.uses)).toEqual(['shared/ui']);
    const ui = await ask('get_module', { module: 'shared/ui' });
    expect(ui.elements).toContainEqual({ name: 'Sign', about: 'Вивіска.', used_by: ['pages/fresh'] });
    const changes = await ask('get_changes');
    expect(changes.new_element_links).toEqual(['pages/fresh -> shared/ui/Sign (Sign)']);
  });

  it('describe a branch as the review does', async () => {
    const changes = await ask('get_changes', { head: HEAD });
    const { reviews } = openProject({ path: shelf, base: BASE, cacheFolder: cache });
    const { review, commits } = reviews.review(BASE, HEAD);
    const fresh = review.violations.current.filter((item) => item.status === 'new');
    expect(changes.commits).toEqual(commits.map((commit) => commit.subject));
    expect(changes.new_violations).toHaveLength(fresh.length);
    expect(changes.size).toEqual(review.diff.size);
    expect(changes.modules['features/reserve-book']).toMatch(/^added/);
    expect(changes.modules['features/rate-book']).toMatch(/^moved from /);
  });

  it('read the code of a branch that is not checked out', async () => {
    const read = (file: string) => call('get_file_changes', { file, head: HEAD });
    const changes = await ask('get_changes', { head: HEAD });
    const pathOf = (status: string): string =>
      changes.files.find((line: string) => line.startsWith(`${status} `)).split(' ')[1];
    const added = pathOf('added');
    expect((await read(added)).text).toBe(`added ${added}\n\n${git('show', `${HEAD}:${added}`)}`);
    expect((await read(pathOf('changed'))).text).toMatch(/\n[+-]/);
    expect((await read(pathOf('moved'))).text).toContain(' from src/widgets/rate-book/');
    expect(await read('src/none.ts')).toMatchObject({ isError: true });
  });

  it('tell about changed files that are not in the graph', async () => {
    git('checkout', '-q', '-b', 'chore/deps');
    write('package.json', '{ "dependencies": { "left-pad": "1.0.0" } }\n');
    write('src/shared/lib/pad.test.ts', 'it.todo("pads");\n');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'deps');
    const changes = await ask('get_changes', { head: 'chore/deps' });
    expect(changes.other_files.join()).toMatch(/package\.json,added src\/shared\/lib\/pad\.test\.ts/);
    const { text } = await call('get_file_changes', { file: 'package.json', head: 'chore/deps' });
    expect(text).toContain('+{ "dependencies": { "left-pad": "1.0.0" } }');
  });

  it('tell which code the application never reaches', async () => {
    write('src/shared/ui/Sign/index.ts', 'export const Sign = 1;\n');
    write('src/shared/ui/Sign/Sign.test.ts', "import { Sign } from './index';\n");
    write('src/widgets/fresh/index.ts', "import { User } from '@/entities/user';\n");
    const all = await ask('get_dead_ends');
    expect(all.starts_at).toEqual(['src/app (layer)']);
    const of = (name: string) => all.dead_ends.find((item: { name: string }) => item.name === name);
    expect(of('widgets/fresh')).toEqual({
      ...{ name: 'widgets/fresh', status: 'new' },
      reason: 'it uses others, but nobody uses it: the chain from app breaks here',
    });
    expect(of('shared/ui/Sign').used_in_tests).toEqual(['src/shared/ui/Sign/Sign.test.ts']);
    expect(of('widgets/message-list').used_by).toEqual(['pages/chat']);
    const widgets = await ask('get_dead_ends', { layer: 'widgets' });
    expect(widgets.dead_ends.map((item: { name: string }) => item.name)).toEqual([
      ...['widgets/footer', 'widgets/fresh', 'widgets/message-list'],
    ]);
    expect((await ask('get_changes')).new_dead_ends).toEqual(['shared/ui/Sign', 'widgets/fresh']);
    // The same list as the screen gets.
    const { reviews } = openProject({ path: shelf, base: BASE, cacheFolder: cache });
    const branch = await ask('get_dead_ends', { head: HEAD });
    const { deadEnds } = reviews.review(BASE, HEAD).review.diff;
    expect(branch.dead_ends).toHaveLength(deadEnds.items.length);
    expect(await call('get_dead_ends', { layer: 'none' })).toMatchObject({ isError: true });
  });

  it('refuse a name of a branch that looks like an option', async () => {
    expect(await call('get_changes', { head: '--output=x' })).toMatchObject({ isError: true });
  });

  it('change the draft that the screen shows', async () => {
    const { design } = openProject({ path: shelf, base: BASE, cacheFolder: cache });
    const steps = [
      { type: 'add-module', module: 'entities/wish' },
      { type: 'add-link', from: 'entities/wish', to: 'pages/home' },
    ];
    const draft = await ask('change_draft', { steps });
    expect(draft.new_violations.map((item: { rule: string }) => item.rule)).toEqual([
      'layer-direction',
    ]);
    expect(design().view().operations).toEqual(steps);
    expect((await ask('change_draft', { undo: true })).steps).toEqual([]);
    expect(await call('change_draft', {})).toMatchObject({ isError: true });
    const wrong = { steps: [{ type: 'add-module', module: 'nowhere/x' }] };
    expect((await call('change_draft', wrong)).text).toContain('Немає шару nowhere');
  });

  it('say how to open a screen that is not running', async () => {
    expect(await call('show_on_screen', { view: '2d' })).toMatchObject({
      ...{ isError: true, text: expect.stringContaining('archview open') },
    });
  });

  it('lead from a plan to finished work', async () => {
    expect((await call('get_plan')).text).toContain('No saved plans yet');
    const { design } = openProject({ path: shelf, base: BASE, cacheFolder: cache });
    design().apply([
      { type: 'add-module', module: 'entities/wish', about: 'Бажане' },
      { type: 'add-link', from: 'entities/wish', to: 'shared/api' },
    ]);
    const plan = design().savePlan();
    expect((await ask('get_plan', { number: plan })).add[0].module).toBe('entities/wish');
    expect((await ask('check', { plan })).plan).toMatchObject({
      matches: false,
      missing: ['add-module entities/wish'],
    });

    write('src/entities/wish/index.ts', "import '@/shared/api';\n");
    expect(await ask('check', { plan })).toMatchObject({
      new_violations: [],
      plan: { matches: true },
    });
  });

  it('count files moved without git as moved work, not as an error', async () => {
    renameSync(join(shelf, 'src/entities/book'), join(shelf, 'src/entities/tome'));
    const changes = await ask('get_changes');
    expect(changes.modules['entities/tome']).toBeDefined();
  });

  it('offer a prompt that explains a branch', async () => {
    const { messages } = await client.getPrompt({ name: 'explain', arguments: { head: HEAD } });
    expect(JSON.stringify(messages)).toContain(HEAD);
  });
});
