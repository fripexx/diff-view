import type { Operation } from '@archview/core';
import type { DraftAction, DraftData, PlanData, PlanList } from '@archview/server';
import { create } from 'zustand';
import {
  changeDraft,
  fetchDraft,
  fetchPlan,
  fetchPlans,
  listenToDraft,
  savePlan,
} from '@/entities/design';
import { buildProject, type Project } from '@/entities/review';

export interface NewModule {
  layer: string;
  name: string;
  about: string;
  dependsOn: string[];
}

interface DraftState {
  draft: DraftData | null;
  /** The draft in the form that the tree and the panel show. */
  project: Project | null;
  library: PlanList;
  /** Open form of a new block. */
  form: NewModule | null;
  /** Module id whose new link waits for its other end. */
  linking: string | null;
  /** What the pointer is over while a link waits for its other end, by name. */
  aim: string | null;
  /** Plan that is open in the panel. */
  plan: PlanData | null;
  error: string | null;
}

export const useDraft = create<DraftState>(() => ({
  draft: null,
  project: null,
  library: { plans: [], presets: [] },
  form: null,
  linking: null,
  aim: null,
  plan: null,
  error: null,
}));
const { setState: set, getState: get } = useDraft;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** An older answer never replaces a newer one. */
function show(draft: DraftData): void {
  const known = get().draft;
  if (known && known.revision > draft.revision) return;
  if (known?.revision === draft.revision && known.savedAs === draft.savedAs) return;
  set({ draft, project: buildProject(draft.review) });
}

/** Runs one request and keeps its error for the screen. True when it went well. */
async function attempt(action: () => Promise<void>): Promise<boolean> {
  try {
    await action();
    set({ error: null });
    return true;
  } catch (error) {
    set({ error: messageOf(error) });
    return false;
  }
}

const act = (action: DraftAction): Promise<boolean> =>
  attempt(async () => show(await changeDraft(action)));

const loadPlans = async (): Promise<void> => set({ library: await fetchPlans() });

/** Module of the draft by its name `layer/module`. */
export const findDraftModule = (name: string): string | null =>
  [...(get().project?.modules.values() ?? [])].find((module) => module.short === name)?.id ?? null;

/** Name of a module or of an element of the shared layer. */
const nameOf = (id: string): string | null =>
  (get().project?.modules.get(id) ?? get().project?.elements.get(id))?.short ?? null;

export const editDraft = {
  /** Shows the draft and follows its changes until the returned function is called. */
  start(): () => void {
    const load = (): void => void attempt(async () => show(await fetchDraft()));
    load();
    void attempt(loadPlans);
    return listenToDraft((revision) => {
      if (revision > (get().draft?.revision ?? -1)) load();
    }, load);
  },

  apply: (...operations: Operation[]): Promise<boolean> => act({ type: 'apply', operations }),
  undo: (): Promise<boolean> => act({ type: 'undo' }),
  redo: (): Promise<boolean> => act({ type: 'redo' }),
  clear: (): Promise<boolean> => act({ type: 'clear' }),
  openBase(preset: string | null, layers?: string[]): Promise<boolean> {
    set({ form: null, linking: null, plan: null });
    const base =
      preset === null
        ? { type: 'project' as const }
        : { type: 'new' as const, preset, ...(layers ? { layers } : {}) };
    return act({ type: 'open', base });
  },

  startAdding(layer: string): void {
    const { form } = get();
    set({ form: { name: '', about: '', dependsOn: [], ...form, layer }, plan: null, linking: null });
  },
  changeForm(change: Partial<NewModule>): void {
    set(({ form }) => ({ form: form && { ...form, ...change } }));
  },
  stopAdding: (): void => set({ form: null }),

  startLinking: (id: string): void => set({ linking: id, aim: null, error: null }),
  stopLinking: (): void => set({ linking: null, aim: null }),
  aimAt: (id: string | null): void => set({ aim: id === null ? null : nameOf(id) }),
  /** The second click: `id` is what the module will use. */
  async finishLinking(id: string): Promise<void> {
    const { linking } = get();
    set({ linking: null, aim: null });
    const [from, to] = [nameOf(linking ?? ''), nameOf(id)];
    if (from !== null && to !== null) await editDraft.apply({ type: 'add-link', from, to });
  },

  savePlan: (): Promise<boolean> =>
    attempt(async () => {
      set({ plan: await savePlan(), form: null });
      await loadPlans();
      show(await fetchDraft());
    }),
  showPlan: (number: number): Promise<boolean> =>
    attempt(async () => set({ plan: await fetchPlan(number), form: null })),
  hidePlan: (): void => set({ plan: null }),
  /** Makes the draft the same as a saved plan. */
  openPlan(plan: number): Promise<boolean> {
    set({ plan: null });
    return act({ type: 'open-plan', plan });
  },
  importPlan: (text: string): Promise<boolean> => act({ type: 'import-plan', text }),
};
