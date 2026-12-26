import { existsSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import type { ProjectInfo } from './contract.js';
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

export function createApp({ path, base, head, port, webFolder = WEB_FOLDER, ...options }: AppOptions) {
  const app = new Hono();
  const reviews = createReviews(path, options);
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
  app.all('/api/*', (context) => context.json({ error: 'Невідомий запит' }, 404));

  if (existsSync(join(webFolder, 'index.html'))) {
    app.use('*', serveStatic({ root: relative(process.cwd(), webFolder) || '.' }));
  } else {
    app.get('/', (context) => context.text('Екран ще не зібрано. Запусти: pnpm build', 503));
  }
  return app;
}
