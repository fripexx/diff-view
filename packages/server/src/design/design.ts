import { basename, resolve } from 'node:path';
import {
  CUSTOM_PRESET,
  defaultCacheFolder,
  emptyProject,
  findPreset,
  openRepository,
  presetConfig,
  starterOperations,
  type ArchitectureConfig,
  type OpenedReview,
} from '@archview/analyzer';
import {
  addOperation,
  applyOperations,
  comparePlan,
  createLinkCheck,
  DraftError,
  evaluateDraft,
  indexElements,
  indexModules,
  linkKey,
  rebaseOperations,
  removedModuleRule,
  toOperations,
  toPlan,
  type DraftResult,
  type Graph,
  type Operation,
  type Plan,
  type PlanComparison,
  type PlanHead,
  type Rule,
} from '@archview/core';
import { designFolder, openStore, type DesignState, type Draft } from './store.js';

/** Steps back that are kept. */
const MAX_HISTORY = 200;
const PROJECT = 'project';

export type DesignBase =
  | { type: 'project' }
  /** `layers` only for the custom preset. */
  | { type: 'new'; preset: string; layers?: string[] | undefined };

interface Foundation {
  graph: Graph;
  config: ArchitectureConfig;
  /** Scanned commit; null for a project from scratch. */
  opened: OpenedReview | null;
}

export interface DesignView extends Foundation, DraftResult {
  revision: number;
  base: Draft['base'];
  operations: Operation[];
  canUndo: boolean;
  canRedo: boolean;
  dropped: Operation[];
  /** Number of the plan that says exactly the same as the draft. */
  savedAs: number | null;
}

/** A module that a link may lead to, with the rules that such a link would break. */
export interface LinkTarget {
  module: string;
  breaks: Pick<Rule, 'id' | 'title'>[];
}

/** Two versions of the project: before the work and after it. */
export interface PlanFacts {
  base: Graph;
  head: Graph;
  config: ArchitectureConfig;
}

export const factsOf = ({ base, config, review }: OpenedReview): PlanFacts => ({
  ...{ base, config },
  head: review.diff.head,
});

export interface PlanInfo {
  number: number;
  created: string;
  base: Plan['base'];
  changes: number;
}

export interface DesignOptions {
  /** Branch that the design starts from. */
  base: string;
  cacheFolder?: string;
  /** Scans one commit; the same commit is asked for many times. */
  openCommit: (commit: string) => OpenedReview;
}

const currentOf = (draft: Draft): Operation[] => draft.history[draft.position] ?? [];

/** Designing of one project: the draft in the cache, the rules and the saved plans. */
export function createDesign(path: string, { base: ref, cacheFolder, openCommit }: DesignOptions) {
  const store = openStore(designFolder(path, cacheFolder ?? defaultCacheFolder()));
  const name = basename(resolve(path));
  const repository = openRepository(path, cacheFolder);

  const foundation = (base: Draft['base']): Foundation => {
    if (base.type === 'new') {
      const preset = findPreset(base.preset, base.layers);
      return { graph: emptyProject(preset, name), config: presetConfig(preset), opened: null };
    }
    const opened = openCommit(base.commit);
    return { graph: opened.base, config: opened.config, opened };
  };

  const startDraft = (base: Draft['base']): Draft => {
    const { config } = foundation(base);
    const first = base.type === 'new' ? starterOperations(config.preset) : [];
    return { base, history: [first], position: 0, dropped: [] };
  };

  const openDraft = (state: DesignState, base: DesignBase): DesignState => {
    if (base.type === 'project') {
      const commit = repository.resolveCommit(ref);
      const draft = state.drafts[PROJECT] ?? startDraft({ type: 'project', ref, commit });
      return { ...state, active: PROJECT, drafts: { ...state.drafts, [PROJECT]: draft } };
    }
    const preset = findPreset(base.preset, base.layers);
    const layers = preset.layers.map((layer) => layer.name);
    // Other own layers mean another project, so its draft is kept separately too.
    const active = `new:${preset.name}${preset.name === CUSTOM_PRESET ? `:${layers.join(',')}` : ''}`;
    const draft = state.drafts[active] ?? startDraft({ type: 'new', preset: preset.name, layers });
    return { ...state, active, drafts: { ...state.drafts, [active]: draft } };
  };

  const push = (draft: Draft, operations: Operation[]): Draft => {
    const history = [...draft.history.slice(0, draft.position + 1), operations].slice(-MAX_HISTORY);
    return { ...draft, history, position: history.length - 1, dropped: [] };
  };

  /** The open draft on the newest commit of its branch. */
  const refresh = (state: DesignState): DesignState => {
    const draft = state.drafts[state.active];
    if (!draft) return openDraft(state, { type: 'project' });
    if (draft.base.type === 'new') return state;
    const commit = repository.resolveCommit(ref);
    if (draft.base.commit === commit && draft.base.ref === ref) return state;
    const base = { type: 'project' as const, ref, commit };
    const { graph, config } = foundation(base);
    const moved = rebaseOperations(graph, currentOf(draft), config.preset.layers);
    const next = moved.dropped.length === 0 ? draft : push(draft, moved.operations);
    return {
      ...state,
      drafts: { ...state.drafts, [state.active]: { ...next, base, dropped: moved.dropped } },
    };
  };

  const readPlan = (number: number): { plan: Plan; text: string } => {
    const found = store.readPlan(number);
    if (!found) {
      const known = store.planNumbers().join(', ');
      throw new DraftError(`Немає плану №${number}. ${known ? `Є: ${known}` : 'Планів ще немає'}`);
    }
    return found;
  };

  const headOf = (draft: Draft, { graph, config }: Foundation, number: number, created: string): PlanHead => ({
    ...{ number, project: graph.project.name, created, preset: config.preset.name },
    base:
      draft.base.type === 'project'
        ? { ref: draft.base.ref, commit: draft.base.commit }
        : { new: true as const, layers: draft.base.layers },
  });

  /** A plan stays the same when its branch moves on, so the commit is not compared. */
  const findSaved = (
    draft: Draft,
    found: Foundation,
    operations: Operation[],
  ): number | null => {
    const head = headOf(draft, found, 1, '-');
    const content = (steps: Operation[]): string => JSON.stringify(toPlan(head, steps));
    const layersOf = ({ base }: Pick<Plan, 'base'>): string =>
      'new' in base ? base.layers.join() : PROJECT;
    const isSame = (number: number): boolean => {
      const { plan } = readPlan(number);
      return (
        plan.preset === head.preset &&
        layersOf(plan) === layersOf(head) &&
        content(toOperations(plan)) === content(operations)
      );
    };
    return store.planNumbers().findLast(isSame) ?? null;
  };

  const describe = (state: DesignState): DesignView => {
    const draft = state.drafts[state.active]!;
    const operations = currentOf(draft);
    const found = foundation(draft.base);
    const { graph, config, opened } = found;
    const { preset, rules, exceptions } = config;
    return {
      ...evaluateDraft(graph, operations, { layers: preset.layers, rules, exceptions }),
      ...{ graph, config, opened, operations },
      revision: state.revision,
      base: draft.base,
      canUndo: draft.position > 0,
      canRedo: draft.position < draft.history.length - 1,
      dropped: draft.dropped,
      savedAs: findSaved(draft, found, operations),
    };
  };

  const change = (next: (draft: Draft) => Draft): DesignView =>
    describe(
      store.update((before) => {
        const state = refresh(before);
        const draft = state.drafts[state.active]!;
        const changed = next(draft);
        if (changed === draft) return state;
        return { ...state, drafts: { ...state.drafts, [state.active]: changed } };
      }),
    );

  const view = (): DesignView => change((draft) => draft);

  return {
    folder: store.folder,
    view,
    watch: store.watch,

    /** All steps or none of them; together they are undone at once. */
    apply: (operations: readonly Operation[]): DesignView =>
      change((draft) => {
        const { graph, config } = foundation(draft.base);
        let current = currentOf(draft);
        for (const operation of operations) {
          current = addOperation(graph, current, operation, config.preset.layers);
        }
        return push(draft, current);
      }),
    undo: (): DesignView =>
      change((draft) => ({ ...draft, position: Math.max(0, draft.position - 1), dropped: [] })),
    redo: (): DesignView =>
      change((draft) => ({
        ...draft,
        position: Math.min(draft.history.length - 1, draft.position + 1),
        dropped: [],
      })),
    /** Back to the start; it can be undone as well. */
    clear: (): DesignView => change((draft) => push(draft, startDraft(draft.base).history[0]!)),
    /** Every base has a draft of its own, so nothing is lost. */
    open: (base: DesignBase): DesignView =>
      describe(store.update((state) => refresh(openDraft(state, base)))),

    /** Opens a plan as a draft. The draft that was there is one undo away. */
    openPlan(plan: Plan): DesignView {
      const base: DesignBase =
        'new' in plan.base
          ? { type: 'new', preset: plan.preset, layers: plan.base.layers }
          : { type: 'project' };
      return describe(
        store.update((before) => {
          const state = refresh(openDraft(before, base));
          const draft = state.drafts[state.active]!;
          const { graph, config } = foundation(draft.base);
          const { operations, dropped } = rebaseOperations(
            graph,
            toOperations(plan),
            config.preset.layers,
          );
          const next = { ...push(draft, operations), dropped };
          return { ...state, drafts: { ...state.drafts, [state.active]: next } };
        }),
      );
    },

    /** What `module` does not use yet: modules and elements of the shared layer. It may be only an idea: `features/new`. */
    targets(module: string): LinkTarget[] {
      const { graph, config, operations } = view();
      const { layers } = config.preset;
      const now = applyOperations(graph, operations, layers).graph;
      const known = indexModules(now, layers);
      const { elements, uses } = indexElements(now, known);
      const all = known.modules.has(module)
        ? operations
        : addOperation(graph, operations, { type: 'add-module', module }, layers);
      const planned = applyOperations(graph, all, layers).graph;
      const check = createLinkCheck(planned, { layers, rules: config.rules });
      const titles = new Map(config.rules.map((rule) => [rule.id, rule.title]));
      const rank = (target: string): number =>
        layers.findIndex((layer) => layer.name === target.split('/')[0]);
      return [...known.modules.keys(), ...elements.keys()]
        .filter((target) => {
          const key = linkKey(module, target);
          const isOwn = target === module || target.startsWith(`${module}/`);
          return !isOwn && !known.links.has(key) && !uses.has(key);
        })
        .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))
        .map((target) => ({
          module: target,
          breaks: check(module, target).map((id) => ({ id, title: titles.get(id) ?? id })),
        }));
    },

    /** Writes the draft as the next plan. The same draft is not written twice. */
    savePlan(): number {
      const { savedAs, operations } = view();
      if (savedAs !== null) return savedAs;
      if (operations.length === 0) throw new DraftError('Чернетка порожня, фіксувати нічого');
      const state = store.read();
      const draft = state.drafts[state.active]!;
      const found = foundation(draft.base);
      const created = new Date().toISOString();
      return store.addPlan((number) =>
        toPlan(headOf(draft, found, number, created), currentOf(draft)),
      ).number;
    },
    readPlan,
    planPath: store.planPath,
    plans: (): PlanInfo[] =>
      store.planNumbers().map((number) => {
        const { plan } = readPlan(number);
        return {
          ...{ number, created: plan.created, base: plan.base },
          changes: toOperations(plan).length,
        };
      }),

    /** What a branch really did, compared with a plan. */
    compare(plan: Plan, { base, head, config }: PlanFacts): PlanComparison {
      const isNew = 'new' in plan.base;
      const preset =
        'new' in plan.base ? findPreset(plan.preset, plan.base.layers) : config.preset;
      const before = isNew ? emptyProject(preset, name) : base;
      return comparePlan(plan, before, head, preset.layers);
    },
  };
}
export type Design = ReturnType<typeof createDesign>;

/** Rules by which the draft is checked, with the one that only drafts have. */
export const designRules = (view: DesignView): Pick<Rule, 'id' | 'title' | 'severity'>[] => [
  ...view.config.rules.map(({ id, title, severity }) => ({ id, title, severity })),
  { ...removedModuleRule },
];
