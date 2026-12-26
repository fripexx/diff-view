import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { defaultCacheFolder } from '@archview/analyzer';
import { z } from 'zod';
import { designFolder } from '../design/store.js';
import type { ScreenAnswer, ScreenRequest, ScreenView } from '../http/contract.js';
import { addressOf } from './view.js';

const recordSchema = z.object({ port: z.int().positive() });
const answerSchema = z.object({
  screens: z.int().nonnegative(),
  note: z.string().optional(),
}) satisfies z.ZodType<ScreenAnswer>;
const WAIT = 20_000;

/** Tells projects apart; the same for every way to write the path. */
export const projectKey = (path: string): string => basename(designFolder(path, ''));

const recordOf = (path: string, cacheFolder = defaultCacheFolder()): string =>
  join(cacheFolder, 'screens', `${projectKey(path)}.json`);

const readPort = (file: string): number | null => {
  try {
    return recordSchema.parse(JSON.parse(readFileSync(file, 'utf8'))).port;
  } catch {
    return null;
  }
};

/** Lets other processes find the server of a project. The result takes the record back. */
export function announce(path: string, port: number, cacheFolder?: string): () => void {
  const file = recordOf(path, cacheFolder);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ port })}\n`);
  return () => {
    // A server that has started later has its own record here.
    if (readPort(file) === port) rmSync(file, { force: true });
  };
}

export interface ShowOptions {
  path: string;
  cacheFolder?: string;
  port?: number;
}

/** Changes how the open screens of a project look. */
export async function showOnScreen(
  { path, cacheFolder, port: wanted }: ShowOptions,
  view: ScreenView,
): Promise<ScreenAnswer & { address: string }> {
  const closed = 'Екран не запущено. Запусти: archview open <шлях>';
  const port = wanted ?? readPort(recordOf(path, cacheFolder));
  if (port === null) throw new Error(closed);
  const origin = `http://127.0.0.1:${port}`;
  let response: Response;
  try {
    response = await fetch(`${origin}/api/screen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ project: projectKey(path), view } satisfies ScreenRequest),
      signal: AbortSignal.timeout(WAIT),
    });
  } catch {
    throw new Error(closed);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const told = z.object({ error: z.string() }).safeParse(body);
    throw new Error(told.success ? told.data.error : `На порту ${port} працює не Diff View`);
  }
  return { ...answerSchema.parse(body), address: addressOf(`${origin}/`, view) };
}
