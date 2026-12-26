import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { formatPlan, parsePlan } from '@archview/analyzer';
import { operationSchema, type Plan } from '@archview/core';
import { z } from 'zod';

const STATE_FILE = 'draft.json';
const PLAN_FILE = 'spec.yaml';
const LOCK_FILE = 'draft.lock';
/** A lock that is older was left by a process that has died. */
const LOCK_LIFETIME = 10_000;
const LOCK_WAIT = 5_000;

const operations = z.array(operationSchema);

const draftSchema = z.strictObject({
  base: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('project'), ref: z.string(), commit: z.string() }),
    z.strictObject({ type: z.literal('new'), preset: z.string(), layers: z.array(z.string()) }),
  ]),
  /** Every state of the draft, for undo and redo. */
  history: z.array(operations).min(1),
  position: z.int().nonnegative(),
  /** Steps that a newer base made impossible. */
  dropped: operations,
});
export type Draft = z.infer<typeof draftSchema>;

const stateSchema = z.strictObject({
  version: z.literal(1),
  /** Grows with every change. */
  revision: z.int().nonnegative(),
  /** Key of the draft that is open. */
  active: z.string(),
  drafts: z.record(z.string(), draftSchema),
});
export type DesignState = z.infer<typeof stateSchema>;

const EMPTY: DesignState = { version: 1, revision: 0, active: '', drafts: {} };

/** Blocks for a moment: changes are rare and short, so this almost never happens. */
const sleep = (time: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, time);
};

/** Written next to the file and renamed, so nobody ever reads a half of it. */
function writeWhole(file: string, text: string): void {
  const partial = `${file}.${randomUUID()}`;
  writeFileSync(partial, text);
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(partial, file);
      return;
    } catch (error) {
      // On Windows a file cannot be replaced while someone reads it.
      if (attempt >= 20) {
        rmSync(partial, { force: true });
        throw error;
      }
      sleep(10);
    }
  }
}

/** Folder of a project in the cache. The project itself is never written to. */
export function designFolder(path: string, cacheFolder: string): string {
  const root = realpathSync.native(resolve(path));
  const hash = createHash('sha256').update(root).digest('hex').slice(0, 12);
  return join(cacheFolder, 'designs', `${basename(root)}-${hash}`);
}

/** The draft and the plans of one project. Several processes may work with them at once. */
export function openStore(folder: string) {
  const stateFile = join(folder, STATE_FILE);
  const lockFile = join(folder, LOCK_FILE);
  const plansFolder = join(folder, 'plans');
  mkdirSync(plansFolder, { recursive: true });

  const read = (): DesignState => {
    if (!existsSync(stateFile)) return EMPTY;
    const text = readFileSync(stateFile, 'utf8');
    try {
      return stateSchema.parse(JSON.parse(text));
    } catch {
      // Kept for a person to look at instead of being overwritten.
      renameSync(stateFile, `${stateFile}.broken-${Date.now()}`);
      return EMPTY;
    }
  };

  const withLock = <T>(action: () => T): T => {
    const start = Date.now();
    let handle: number;
    for (;;) {
      try {
        handle = openSync(lockFile, 'wx');
        break;
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code !== 'EEXIST' && code !== 'EPERM') throw error;
        const made = statSync(lockFile, { throwIfNoEntry: false })?.mtimeMs;
        if (made !== undefined && Date.now() - made > LOCK_LIFETIME) {
          rmSync(lockFile, { force: true });
        } else if (Date.now() - start > LOCK_WAIT) {
          throw new Error('Чернетку зараз змінює інший процес, спробуй ще раз');
        } else sleep(10);
      }
    }
    try {
      return action();
    } finally {
      closeSync(handle);
      rmSync(lockFile, { force: true });
    }
  };

  const numbers = (): number[] =>
    readdirSync(plansFolder)
      .filter((name) => /^\d+$/.test(name) && existsSync(join(plansFolder, name, PLAN_FILE)))
      .map(Number)
      .sort((a, b) => a - b);
  const planPath = (number: number): string => join(plansFolder, String(number), PLAN_FILE);

  return {
    folder,
    read,

    /** Nothing is written when `change` gives back the same state. */
    update(change: (state: DesignState) => DesignState): DesignState {
      return withLock(() => {
        const state = read();
        const next = change(state);
        if (next === state) return state;
        const saved = { ...next, revision: state.revision + 1 };
        writeWhole(stateFile, `${JSON.stringify(saved)}\n`);
        return saved;
      });
    },

    planNumbers: numbers,
    planPath,
    /** Null when there is no such plan. */
    readPlan(number: number): { plan: Plan; text: string } | null {
      const file = planPath(number);
      if (!Number.isSafeInteger(number) || !existsSync(file)) return null;
      const text = readFileSync(file, 'utf8');
      return { plan: parsePlan(text, file), text };
    },
    /** Saved plans are never changed: every one gets the next number. */
    addPlan(make: (number: number) => Plan): Plan {
      return withLock(() => {
        const plan = make((numbers().at(-1) ?? 0) + 1);
        mkdirSync(join(plansFolder, String(plan.number)), { recursive: true });
        writeWhole(planPath(plan.number), formatPlan(plan));
        return plan;
      });
    },

    /** Tells about changes of the draft, also those made by other processes. */
    watch(listener: (revision: number) => void): () => void {
      let last = read().revision;
      let timer: NodeJS.Timeout | undefined;
      const check = (): void => {
        const { revision } = read();
        if (revision === last) return;
        last = revision;
        listener(revision);
      };
      const watcher = watch(folder, (_, name) => {
        if (name !== null && name !== STATE_FILE) return;
        clearTimeout(timer);
        timer = setTimeout(check, 20);
      });
      watcher.on('error', () => {});
      return () => {
        clearTimeout(timer);
        watcher.close();
      };
    },
  };
}
export type Store = ReturnType<typeof openStore>;
