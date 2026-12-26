import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DraftData, ReviewData, Steps } from '@archview/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BASE, createShelf, HEAD } from '../../../fixtures/shelf.js';
import { createReviews } from '../../server/src/http/reviews.js';
import { createApp } from '../../server/src/http/app.js';
import { applicationLevel, moduleLevel, type Level } from '@/entities/review/model/levels';
import { buildProject, usersOf, type Project } from '@/entities/review/model/project';
import type { SchemeItem } from '@/shared/scheme';
import { applicationScheme, insideScheme } from '@/entities/review/model/scheme';
import { commitTimeline } from '@/entities/review/model/timeline';

let folder: string;
let data: ReviewData;
let steps: Steps;
let project: Project;
let level: Level;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'archview-web-'));
  createShelf(join(folder, 'shelf'));
  const reviews = createReviews(join(folder, 'shelf'), { cacheFolder: join(folder, 'cache') });
  data = reviews.review(BASE, HEAD);
  steps = (await reviews.steps(data.id)) ?? [];
  project = buildProject(data);
  level = applicationLevel(project);
}, 60_000);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const sum = (items: { before: number; after: number }[], side: 'before' | 'after'): number =>
  items.reduce((total, item) => total + item[side], 0);
const moduleOf = (short: string) => {
  const module = [...project.modules.values()].find((item) => item.short === short);
  if (!module) throw new Error(`No module ${short}`);
  return module;
};

describe('dead ends', () => {
  it('are the same in all three views', () => {
    const { items } = project.dead;
    expect(items.length).toBe(data.review.diff.deadEnds.items.length);
    expect(new Set(items.map((item) => item.level))).toEqual(new Set([1, 2, 3]));
    const modules = new Set(items.map((item) => item.module));

    // The tree and the floors are drawn from the same level.
    const { scene } = applicationLevel(project, { showDead: true });
    const blocks = scene.blocks.filter((block) => block.dead !== null).map(({ id }) => id);
    expect(new Set(blocks)).toEqual(modules);
    const cards = applicationScheme(project).scheme.columns.flatMap((column) => column.items);
    const units = cards.flatMap((card): { id: string; dead: unknown }[] => card.rows ?? [card]).filter((one) => one.dead !== null);
    expect(new Set(units.map(({ id }) => id))).toEqual(new Set(items.map((item) => item.id)));
  });

  it('colour only their own part of a folder, and its size stays', () => {
    const api = moduleOf('shared/api');
    const { scene } = applicationLevel(project, { showDead: true });
    const block = scene.blocks.find(({ id }) => id === api.id)!;
    expect(block.dead).toMatchObject({ word: '1 з 2', isCut: true });
    expect(block.slabs.map((slab) => slab.dead)).toEqual([undefined, 3]);
    expect(sum(block.slabs, 'after')).toBe(api.after);
  });
});

describe('project', () => {
  it('has the same sizes as the review', () => {
    const { before, after } = data.review.diff.size;
    const files = [...project.files.values()];
    const inModules = [...project.modules.values()];
    expect([sum(files, 'before'), sum(files, 'after')]).toEqual([before.loc, after.loc]);
    expect(sum([...inModules, ...project.outside], 'after')).toBe(after.loc);
    expect(sum([...inModules, ...project.outside], 'before')).toBe(before.loc);
  });

  it('splits every module into parts without a rest', () => {
    for (const module of project.modules.values()) {
      expect([sum(module.parts, 'before'), sum(module.parts, 'after')]).toEqual([
        module.before,
        module.after,
      ]);
    }
  });

  it('keeps what is gone and tells where a module came from', () => {
    expect(moduleOf('features/request-book').status).toBe('removed');
    expect(moduleOf('features/reserve-book').status).toBe('added');
    expect(moduleOf('features/rate-book')).toMatchObject({
      status: 'moved',
      movedFrom: { short: 'widgets/rate-book', layer: 'layer:src/widgets' },
    });
  });

  it('puts the top layer without slices on the trunk', () => {
    expect(project.layers.map(({ name, isCore }) => [name, isCore])).toEqual([
      ['app', true],
      ['pages', false],
      ['widgets', false],
      ['features', false],
      ['entities', false],
      ['shared', false],
    ]);
  });

  it('has the violations of the review, new ones first', () => {
    const { current } = data.review.violations;
    expect(project.problems).toHaveLength(current.length);
    expect(project.problems.map((problem) => problem.isNew)).toEqual([
      ...current.filter((item) => item.status === 'new').map(() => true),
      ...current.filter((item) => item.status !== 'new').map(() => false),
    ]);
  });
});

describe('levels', () => {
  it('draws a ghost and a dashed way for a moved module', () => {
    const { blocks, links } = level.scene;
    const ghost = blocks.find((block) => block.ghost);
    expect(ghost).toMatchObject({ label: 'rate-book', floor: 'layer:src/widgets' });
    expect(links.filter((link) => link.move)).toEqual([
      expect.objectContaining({ from: ghost?.id, to: moduleOf('features/rate-book').id }),
    ]);
  });

  it('marks links that break rules', () => {
    const bad = level.scene.links.filter((link) => link.bad);
    const names = bad.map(({ from, to }) =>
      [from, to].map((id) => project.modules.get(id)?.short).join(' > '),
    );
    expect(names).toContain('features/reserve-book > features/auth');
    expect(names).toContain('widgets/header > pages/profile');
  });

  it('only links blocks that exist, on every level', () => {
    const levels = [level, ...[...project.modules.keys()].map((id) => moduleLevel(project, id))];
    for (const { scene } of levels) {
      const ids = new Set(scene.blocks.map((block) => block.id));
      const floors = new Set(scene.floors.map((floor) => floor.id));
      expect(ids.size).toBe(scene.blocks.length);
      expect(scene.blocks.every((block) => floors.has(block.floor))).toBe(true);
      expect(scene.links.every(({ from, to }) => ids.has(from) && ids.has(to))).toBe(true);
    }
  });

  it('shows all files of an opened module', () => {
    const module = moduleOf('features/reserve-book');
    const { blocks, floors } = moduleLevel(project, module.id).scene;
    const files = blocks.filter((block) => block.action === 'open');
    expect(files).toHaveLength(
      [...project.files.values()].filter((file) => file.module === module.id).length,
    );
    expect(floors.map((floor) => floor.label)).toEqual([
      'Вищі шари',
      'index',
      'ui',
      'model',
      'api',
      'Цей шар і нижчі',
    ]);
  });
});

describe('timeline', () => {
  it('starts as base and ends as head', () => {
    const timeline = commitTimeline(project, level, steps);
    for (const block of level.scene.blocks) {
      for (const slab of block.slabs) {
        expect(timeline.slab(slab, block, 0).lines).toBe(slab.before);
        if (!block.ghost) expect(timeline.slab(slab, block, 1).lines).toBe(slab.after);
      }
      expect(timeline.block(block, 1)).toBe(1);
      if (block.status !== null) expect(timeline.block(block, 0)).toBe(0);
    }
    for (const link of level.scene.links) {
      expect(timeline.link(link, 1)).toBe(1);
      if (link.status !== null || link.move) expect(timeline.link(link, 0)).toBe(0);
    }
  });

  it('shows a module from the commit that added it', () => {
    const timeline = commitTimeline(project, level, steps);
    const { id } = moduleOf('entities/reservation');
    const block = level.scene.blocks.find((item) => item.id === id);
    if (!block) throw new Error('No block');
    const first = steps.findIndex((step) => step.nodes[id] !== undefined) + 1;
    expect(first).toBeGreaterThan(1);
    expect(timeline.block(block, (first - 1) / steps.length)).toBe(0);
    expect(timeline.block(block, first / steps.length)).toBe(1);
  });
});

describe('draft', () => {
  const askDraft = async (action: unknown): Promise<Project> => {
    const app = createApp({
      ...{ path: join(folder, 'shelf'), base: BASE, head: HEAD, port: () => 1 },
      cacheFolder: join(folder, 'cache'),
    });
    const host = '127.0.0.1:1';
    const response = await app.request('/api/draft', {
      method: 'POST',
      headers: { host, origin: `http://${host}` },
      body: JSON.stringify(action),
    });
    return buildProject(((await response.json()) as DraftData).review);
  };

  it('gives planned blocks a size and marks a broken rule', async () => {
    const draft = await askDraft({
      type: 'apply',
      operations: [
        { type: 'add-module', module: 'entities/wish' },
        { type: 'add-link', from: 'entities/wish', to: 'pages/home' },
      ],
    });
    const { scene } = applicationLevel(draft, { canAdd: true });
    const block = scene.blocks.find((item) => item.id === 'slice:src/entities/wish');
    expect(block?.status).toBe('added');
    expect(block?.slabs.every((slab) => slab.after > 0 && slab.before === 0)).toBe(true);
    expect(scene.links.find((link) => link.from === block?.id)).toMatchObject({
      status: 'added',
      bad: true,
    });
  });

  it('shows a removed module as an outline with the links that are left', async () => {
    const draft = await askDraft({
      type: 'apply',
      operations: [{ type: 'remove-module', module: 'entities/book' }],
    });
    const module = [...draft.modules.values()].find((item) => item.short === 'entities/book');
    expect(module?.status).toBe('removed');
    const left = draft.moduleLinks.filter((link) => link.to === module?.id);
    expect(left.length).toBeGreaterThan(0);
    expect(left.every((link) => link.status === 'removed' && link.problems.length > 0)).toBe(true);
  });

  it('shows empty layers of a new project', async () => {
    const draft = await askDraft({ type: 'open', base: { type: 'new', preset: 'fsd' } });
    const names = ['app', 'pages', 'widgets', 'features', 'entities', 'shared'];
    expect(draft.layers.map((layer) => layer.name)).toEqual(names);
    expect(draft.layers[0]?.isCore).toBe(true);
    expect(applicationLevel(draft, { canAdd: true }).scene.floors.map((floor) => floor.canAdd)).toEqual(
      [false, true, true, true, true, true],
    );
  });
});

describe('scheme', () => {
  const rowsOf = (items: SchemeItem[]) => items.flatMap(({ rows }) => rows ?? []);

  it('shows the same changes as the tree', () => {
    const { scheme, ghosts } = applicationScheme(project);
    const items = scheme.columns.flatMap((column) => column.items);
    const statuses = (all: { id: string; status: unknown }[]): string[] =>
      all.map(({ id, status }) => `${id} ${status}`).sort();
    expect(statuses(items)).toEqual(statuses(level.scene.blocks));
    expect([...ghosts]).toEqual([...level.ghosts]);
    const moves = (links: { move: boolean; id: string }[]): string[] =>
      links.filter((link) => link.move).map(({ id }) => id);
    expect(moves(scheme.links)).toEqual(moves(level.scene.links));
  });

  it('has every element of head and every one that is gone', () => {
    const { head, elements } = data.review.diff;
    const rows = rowsOf(applicationScheme(project).scheme.columns.flatMap(({ items }) => items));
    const ids = (status: 'present' | 'removed'): string[] =>
      rows.filter((row) => (row.status === 'removed') === (status === 'removed')).map(({ id }) => id);
    expect(ids('present').sort()).toEqual(head.elements.map(({ id }) => id).sort());
    expect(ids('removed')).toEqual(
      elements.filter(({ status }) => status === 'removed').map(({ id }) => id),
    );
  });

  it('leads links to elements instead of folders of the shared layer', () => {
    const { head, elementLinks } = data.review.diff;
    const { links, columns } = applicationScheme(project).scheme;
    const items = columns.flatMap((column) => column.items);
    const known = new Set([...items, ...rowsOf(items)].map(({ id }) => id));
    expect(links.filter(({ from, to }) => !known.has(from) || !known.has(to))).toEqual([]);

    const folders = new Set(head.elements.map(({ parent }) => parent));
    const isPlain = ({ from, to }: { from: string; to: string }): boolean =>
      !folders.has(from) && !folders.has(to);
    const plain = links.filter((link) => !link.quiet && !link.move && link.status !== 'removed');
    expect(plain).toHaveLength(head.rollups.modules.filter(isPlain).length);
    const added = links.filter((link) => link.quiet && link.status === 'added').map(({ id }) => id);
    const expected = elementLinks
      .filter(({ status }) => status === 'added')
      .map(({ from, to }) => `${from}\n${to}`);
    expect(expected.length).toBeGreaterThan(0);
    expect(added).toEqual(expect.arrayContaining(expected));
  });

  it('plays the commits: elements and their links come when they are written', () => {
    const { sources, ghosts, scheme } = applicationScheme(project);
    const timeline = commitTimeline(project, { sources, ghosts }, steps);
    for (const entry of scheme.columns.flatMap(({ items }) => [...items, ...rowsOf(items)])) {
      expect(timeline.block(entry, 1), entry.id).toBe(1);
      if (entry.status !== null) expect(timeline.block(entry, 0), entry.id).toBe(0);
    }
    for (const link of scheme.links) {
      expect(timeline.link(link, 1), link.id).toBe(1);
      if (link.status !== null || link.move) expect(timeline.link(link, 0), link.id).toBe(0);
    }
  });

  it('counts the modules that use an element', () => {
    const used = [...project.elements.values()].filter(({ id }) => usersOf(project, id).length > 0);
    expect(used.length).toBeGreaterThan(0);
  });
});

describe('scheme from inside', () => {
  const idsOf = (place: string): string[] =>
    insideScheme(project, place).scheme.columns.flatMap(({ items }) => items.map(({ id }) => id));
  const folderOf = (id: string): string => project.elements.get(id)?.module ?? id;

  it('has the files and the neighbours that the tree has', () => {
    for (const { id: module } of project.modules.values()) {
      const tree = moduleLevel(project, module).scene;
      const { links } = insideScheme(project, module).scheme;
      const own = [...project.files.values()].filter((file) => file.module === module);
      const ids = idsOf(module);
      expect(new Set(ids).size, module).toBe(ids.length);
      expect(ids.filter((id) => project.files.has(id)).sort()).toEqual(own.map(({ id }) => id).sort());
      const pairs = new Set(links.map(({ from, to }) => `${folderOf(from)}\n${folderOf(to)}`));
      expect([...pairs].sort(), module).toEqual(tree.links.map(({ id }) => id).sort());
      expect(links.filter(({ from, to }) => !ids.includes(from) || !ids.includes(to))).toEqual([]);
    }
  });

  it('names elements instead of folders of the shared layer', () => {
    const { id } = moduleOf('entities/reservation');
    const { links } = insideScheme(project, id).scheme;
    const exact = links.filter(({ to }) => project.elements.has(to));
    expect(exact.length).toBeGreaterThan(0);
    expect(exact.every(({ from }) => project.files.has(from))).toBe(true);
    expect(links.filter(({ to }) => to.startsWith('segment:'))).toEqual([]);
    const used = project.elementLinks.filter((link) => link.from === id).map(({ to }) => to);
    expect(new Set(exact.map(({ to }) => to))).toEqual(new Set(used));
  });

  it('shows who uses an element and what it uses', () => {
    for (const { id, files } of project.elements.values()) {
      const { links } = insideScheme(project, id).scheme;
      expect(idsOf(id)).toEqual(expect.arrayContaining(files));
      const ends = (end: 'from' | 'to') =>
        new Set(links.map((link) => link[end]).filter((one) => !project.files.has(one)));
      const all = project.elementLinks;
      expect(ends('from'), id).toEqual(new Set(all.filter(({ to }) => to === id).map(({ from }) => from)));
      expect(ends('to'), id).toEqual(new Set(all.filter(({ from }) => from === id).map(({ to }) => to)));
    }
  });

  it('plays the commits', () => {
    for (const place of [...project.modules.keys(), ...project.elements.keys()]) {
      const { sources, ghosts, scheme } = insideScheme(project, place);
      const timeline = commitTimeline(project, { sources, ghosts }, steps);
      for (const link of scheme.links) {
        expect(timeline.link(link, 1), link.id).toBe(1);
        if (link.status !== null) expect(timeline.link(link, 0), link.id).toBe(0);
      }
    }
  });
});
