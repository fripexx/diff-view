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
import { applicationScheme } from '@/entities/review/model/scheme';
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
  it('has every module and every element of head', () => {
    const { head } = data.review.diff;
    const items = applicationScheme(project).columns.flatMap((column) => column.items);
    const present = [...project.modules.values()].filter(({ status }) => status !== 'removed');
    expect(items.map(({ id }) => id).sort()).toEqual(present.map(({ id }) => id).sort());
    const rows = items.flatMap(({ rows: own }) => own ?? []);
    expect(rows.map(({ id }) => id).sort()).toEqual(head.elements.map(({ id }) => id).sort());
  });

  it('leads links to elements instead of folders of the shared layer', () => {
    const { head } = data.review.diff;
    const { links, columns } = applicationScheme(project);
    const known = new Set(
      columns.flatMap(({ items }) =>
        items.flatMap(({ id, rows }) => [id, ...(rows ?? []).map((row) => row.id)]),
      ),
    );
    expect(links.filter(({ from, to }) => !known.has(from) || !known.has(to))).toEqual([]);
    const folders = new Set(head.elements.map(({ parent }) => parent));
    const plain = links.filter((link) => !link.quiet);
    const expected = head.rollups.modules.filter(
      ({ from, to }) => !folders.has(from) && !folders.has(to),
    );
    expect(plain).toHaveLength(expected.length);
    expect(links.length - plain.length).toBeGreaterThanOrEqual(head.elementLinks.length);
  });

  it('counts the modules that use an element', () => {
    const used = [...project.elements.values()].filter(({ id }) => usersOf(project, id).length > 0);
    expect(used.length).toBeGreaterThan(0);
  });
});
