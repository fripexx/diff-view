import { existsSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import { CUSTOM_PRESET, parsePlan, presets, REVIEW_VERSION } from '@archview/analyzer';
import { operationSchema } from '@archview/core';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { createDesign, designRules, type Design, type DesignView } from '../design/design.js';
import type { DraftAction, DraftData, PlanData, PlanList, ProjectInfo } from './contract.js';
import { guard } from './guard.js';
import { createReviews } from './reviews.js';

/** The built screen, packages/web/dist. */
export const WEB_FOLDER = fileURLToPath(new URL('../../../web/dist', import.meta.url));

export interface AppOptions {
  path: string;
  base: string;
  head: string;
  config?: string;
  cacheFolder?: string;
  webFolder?: string;
  /** Known only after the server has started, so it is asked for on every request. */
  port: () => number;
}

const MAX_BODY = 1024 * 1024;
/** Keeps the connection open and notices when the page is gone. */
const ALIVE_EVERY = 25_000;

const actionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('apply'), operations: z.array(operationSchema).min(1) }),
  z.strictObject({ type: z.enum(['undo', 'redo', 'clear']) }),
  z.strictObject({
    type: z.literal('open'),
    base: z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('project') }),
      z.strictObject({
        type: z.literal('new'),
        preset: z.enum([...presets.keys(), CUSTOM_PRESET]),
        layers: z.array(z.string()).optional(),
      }),
    ]),
  }),
  z.strictObject({ type: z.literal('open-plan'), plan: z.int().positive() }),
  z.strictObject({ type: z.literal('import-plan'), text: z.string() }),
]) satisfies z.ZodType<DraftAction, unknown>;

function runAction(design: Design, action: DraftAction): DesignView {
  switch (action.type) {
    case 'apply':
      return design.apply(action.operations);
    case 'open':
      return design.open(action.base);
    case 'open-plan':
      return design.openPlan(design.readPlan(action.plan).plan);
    case 'import-plan':
      return design.openPlan(parsePlan(action.text));
    default:
      return design[action.type]();
  }
}

/** A draft looks like a branch without commits that is compared with its base. */
function toDraftData(view: DesignView): DraftData {
  const { base, opened, config } = view;
  const { revision, operations, canUndo, canRedo, dropped, savedAs } = view;
  const isProject = base.type === 'project';
  const commit = isProject ? base.commit : '';
  const from = isProject ? base.ref : 'порожній проєкт';
  return {
    ...{ revision, base, operations, canUndo, canRedo, dropped, savedAs },
    review: {
      // Files are taken from the commit that the draft stands on.
      id: `${commit}-${commit}`,
      ...{ base: from, head: 'чернетка', merged: false, commits: [] },
      review: {
        version: REVIEW_VERSION,
        source: {
          base: { ref: from, commit },
          head: { ref: 'чернетка', commit: '' },
          ...{ mergeBase: commit, beforeMerge: null },
        },
        diff: view.diff,
        violations: view.violations,
        unusedExceptions: opened?.review.unusedExceptions ?? [],
        exclusions: { onlyInBase: [], onlyInHead: [] },
        otherFiles: [],
      },
      rules: designRules(view),
      layers: config.preset.layers.map((layer) => layer.name),
    },
  };
}

export function createApp({ path, base, head, port, webFolder = WEB_FOLDER, ...options }: AppOptions) {
  const app = new Hono();
  const reviews = createReviews(path, options);
  // Opened on the first request, so a review does not need the cache of drafts.
  let design: Design | undefined;
  const getDesign = (): Design =>
    (design ??= createDesign(path, { ...options, base, openCommit: reviews.openCommit }));
  const missing = { error: 'Такого файлу немає у двох версіях, які порівнюються' };

  app.use(guard(port));
  app.onError((error, context) => context.json({ error: error.message }, 400));

  app.get('/api/project', (context) =>
    context.json({
      name: basename(resolve(path)),
      base,
      head: head === 'HEAD' ? reviews.currentBranch() : head,
    } satisfies ProjectInfo),
  );
  app.get('/api/branches', (context) =>
    context.json(reviews.branches(context.req.query('base') ?? base)),
  );
  app.get('/api/review', (context) =>
    context.json(
      reviews.review(context.req.query('base') ?? base, context.req.query('head') ?? head),
    ),
  );
  app.get('/api/reviews/:id/steps', async (context) => {
    const steps = await reviews.steps(context.req.param('id'));
    return steps ? context.json(steps) : context.json(missing, 404);
  });
  app.get('/api/reviews/:id/file', (context) => {
    const file = reviews.file(context.req.param('id'), context.req.query('path') ?? '');
    return file ? context.json(file) : context.json(missing, 404);
  });
  app.get('/api/reviews/:id/plan', (context) => {
    const opened = reviews.opened(context.req.param('id'));
    if (!opened) return context.json(missing, 404);
    const { plan } = getDesign().readPlan(Number(context.req.query('number')));
    return context.json(getDesign().compare(plan, opened));
  });

  app.get('/api/draft', (context) => context.json(toDraftData(getDesign().view())));
  app.post('/api/draft', bodyLimit({ maxSize: MAX_BODY }), async (context) => {
    const parsed = actionSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return context.json({ error: 'Незрозуміла дія з чернеткою' }, 400);
    return context.json(toDraftData(runAction(getDesign(), parsed.data)));
  });
  app.get('/api/draft/targets', (context) =>
    context.json(getDesign().targets(context.req.query('module') ?? '')),
  );
  app.get('/api/draft/events', (context) =>
    streamSSE(context, async (stream) => {
      const stop = getDesign().watch((revision) => {
        void stream.writeSSE({ event: 'draft', data: String(revision) });
      });
      stream.onAbort(stop);
      while (!stream.aborted) {
        await stream.writeSSE({ event: 'alive', data: '' });
        await stream.sleep(ALIVE_EVERY);
      }
      stop();
    }),
  );
  app.get('/api/plans', (context) =>
    context.json({
      plans: getDesign().plans(),
      presets: [...presets.values()].map((preset) => ({
        name: preset.name,
        layers: preset.layers.map((layer) => layer.name),
      })),
    } satisfies PlanList),
  );
  const planData = (number: number): PlanData => {
    const { text } = getDesign().readPlan(number);
    const info = getDesign().plans().find((plan) => plan.number === number)!;
    return { ...info, text, file: getDesign().planPath(number) };
  };
  app.get('/api/plans/:number', (context) =>
    context.json(planData(Number(context.req.param('number')))),
  );
  app.post('/api/plans', (context) => context.json(planData(getDesign().savePlan())));
  app.all('/api/*', (context) => context.json({ error: 'Невідомий запит' }, 404));

  if (existsSync(join(webFolder, 'index.html'))) {
    app.use('*', serveStatic({ root: relative(process.cwd(), webFolder) || '.' }));
  } else {
    app.get('/', (context) => context.text('Екран ще не зібрано. Запусти: pnpm build', 503));
  }
  return app;
}
