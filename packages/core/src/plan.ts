import { z } from 'zod';
import type { Operation } from './draft.js';
import { indexElements } from './elements.js';
import { indexModules, linkKey, type LayerInfo, type ModuleLink } from './modules.js';
import { compare } from './order.js';
import type { Graph } from './schema.js';

export const PLAN_VERSION = 1;

const text = z.string().trim().min(1);
const list = <T extends z.ZodType>(item: T) => z.array(item).nullish().transform((value) => value ?? []);
const ARROW = ' -> ';
const arrow = z
  .string()
  .regex(/^\S+\s*->\s*\S+$/, 'звʼязок записують так: features/a -> entities/b');

/** A design that is ready to be built. `docs/spec.md` describes every field for people. */
export const planSchema = z.strictObject({
  version: z.literal(PLAN_VERSION),
  /** Grows with every saved plan of the project. */
  number: z.int().positive(),
  project: text,
  /** ISO time. */
  created: text,
  preset: text,
  base: z.union([
    /** Changes to an existing project. */
    z.strictObject({ ref: text, commit: text }),
    /** A project from scratch; the layers go from the top one down. */
    z.strictObject({ new: z.literal(true), layers: z.array(text).min(1) }),
  ]),
  add: list(
    z.strictObject({ module: text, about: text.optional(), depends_on: list(text) }),
  ),
  remove: list(text),
  connect: list(arrow),
  disconnect: list(arrow),
  describe: list(z.strictObject({ module: text, about: text })),
});
export type Plan = z.infer<typeof planSchema>;

const splitArrow = (value: string): { from: string; to: string } => {
  const [from = '', to = ''] = value.split('->').map((part) => part.trim());
  return { from, to };
};

export type PlanHead = Pick<Plan, 'number' | 'project' | 'created' | 'preset' | 'base'>;

/** Links of a planned module are listed under it, other links under `connect`. */
export function toPlan(head: PlanHead, operations: readonly Operation[]): Plan {
  const pick = <T extends Operation['type']>(type: T) =>
    operations.filter((item): item is Extract<Operation, { type: T }> => item.type === type);
  const added = pick('add-module');
  const names = new Set(added.map((item) => item.module));
  const links = pick('add-link');
  const toArrow = ({ from, to }: { from: string; to: string }): string => `${from}${ARROW}${to}`;
  return {
    version: PLAN_VERSION,
    ...head,
    add: added.map(({ module, about }) => ({
      module,
      ...(about === undefined || about === '' ? {} : { about }),
      depends_on: links.filter((link) => link.from === module).map((link) => link.to),
    })),
    remove: pick('remove-module').map((item) => item.module),
    connect: links.filter((link) => !names.has(link.from)).map(toArrow),
    disconnect: pick('remove-link').map(toArrow),
    describe: pick('describe').map(({ module, about }) => ({ module, about })),
  };
}

/** The steps that lead from the base to the plan. */
export const toOperations = (plan: Plan): Operation[] => [
  ...plan.remove.map((module): Operation => ({ type: 'remove-module', module })),
  ...plan.add.map(
    ({ module, about }): Operation => ({
      type: 'add-module',
      module,
      ...(about === undefined ? {} : { about }),
    }),
  ),
  ...plan.add.flatMap(({ module, depends_on }) =>
    depends_on.map((to): Operation => ({ type: 'add-link', from: module, to })),
  ),
  ...plan.connect.map((value): Operation => ({ type: 'add-link', ...splitArrow(value) })),
  ...plan.disconnect.map((value): Operation => ({ type: 'remove-link', ...splitArrow(value) })),
  ...plan.describe.map((item): Operation => ({ type: 'describe', ...item })),
];

export type PlanItem =
  | { type: 'add-module' | 'remove-module'; module: string }
  | { type: 'add-link' | 'remove-link'; from: string; to: string };

export interface PlanComparison {
  /** In the plan and in the code. */
  done: PlanItem[];
  /** In the plan only. */
  missing: PlanItem[];
  /** Built, but not as planned: a module in another layer, a link the other way round. */
  different: { planned: PlanItem; actual: PlanItem }[];
  /** In the code only. */
  extra: PlanItem[];
}

const sortItems = (items: PlanItem[]): PlanItem[] => {
  const key = (item: PlanItem): string =>
    'module' in item ? `0 ${item.type} ${item.module}` : `1 ${item.type} ${item.from} ${item.to}`;
  return items.sort((a, b) => compare(key(a), key(b)));
};

/**
 * Compares a plan with what a branch really changed between `base` and `head`. Links of a module
 * that was not built, or that is not in the plan at all, are not listed one by one.
 */
export function comparePlan(
  plan: Plan,
  base: Graph,
  head: Graph,
  layers: readonly LayerInfo[],
): PlanComparison {
  const before = indexModules(base, layers);
  const after = indexModules(head, layers);
  const [oldUses, uses] = [indexElements(base, before).uses, indexElements(head, after).uses];
  const result: PlanComparison = { done: [], missing: [], different: [], extra: [] };
  const nameOf = (module: string): string => module.split('/').at(-1) ?? module;
  const isNew = (module: string): boolean =>
    after.modules.has(module) && !before.modules.has(module);
  const plannedModules = new Set(plan.add.map((item) => item.module));

  /** Where a planned module really is; null when it was not built. */
  const places = new Map<string, string | null>();
  const taken = new Set<string>();
  for (const { module } of plan.add) {
    const planned: PlanItem = { type: 'add-module', module };
    if (after.modules.has(module)) {
      result.done.push(planned);
      places.set(module, module);
      continue;
    }
    const other = [...after.modules.keys()].find(
      (item) =>
        isNew(item) &&
        nameOf(item) === nameOf(module) &&
        !plannedModules.has(item) &&
        !taken.has(item),
    );
    places.set(module, other ?? null);
    if (other === undefined) result.missing.push(planned);
    else {
      taken.add(other);
      result.different.push({ planned, actual: { type: 'add-module', module: other } });
    }
  }
  for (const module of plan.remove) {
    const list = after.modules.has(module) ? result.missing : result.done;
    list.push({ type: 'remove-module', module });
  }

  const known = new Set<string>();
  /** Links of modules that the plan describes by elements, so elements are compared too. */
  const exact = new Set<string>();
  const whole = new Set<string>();
  const folderOf = (name: string): string | null => {
    const folder = name.slice(0, name.lastIndexOf('/'));
    return after.modules.has(folder) || before.modules.has(folder) ? folder : null;
  };
  const place = (module: string): string | null =>
    places.has(module) ? (places.get(module) ?? null) : module;
  for (const operation of toOperations(plan)) {
    if (operation.type !== 'add-link' && operation.type !== 'remove-link') continue;
    const planned: PlanItem = { type: operation.type, from: operation.from, to: operation.to };
    const [from, to] = [place(operation.from), place(operation.to)];
    if (from === null || to === null) continue;
    known.add(linkKey(from, to));
    const folder = folderOf(to);
    if (folder === null) whole.add(linkKey(from, to));
    else exact.add(linkKey(from, folder)).forEach((key) => known.add(key));
    const exists = after.links.has(linkKey(from, to)) || uses.has(linkKey(from, to));
    if (exists === (operation.type === 'add-link')) {
      result.done.push(planned);
      continue;
    }
    const back = linkKey(to, from);
    if (operation.type === 'add-link' && after.links.has(back) && !before.links.has(back)) {
      known.add(back);
      result.different.push({ planned, actual: { type: 'add-link', from: to, to: from } });
    } else result.missing.push(planned);
  }

  const extraModules = new Set<string>();
  for (const module of after.modules.keys()) {
    if (!isNew(module) || plannedModules.has(module) || taken.has(module)) continue;
    extraModules.add(module);
    result.extra.push({ type: 'add-module', module });
  }
  const removed = new Set(plan.remove);
  for (const module of before.modules.keys()) {
    if (after.modules.has(module) || removed.has(module)) continue;
    result.extra.push({ type: 'remove-module', module });
  }
  const addExtraLinks = (
    type: 'add-link' | 'remove-link',
    links: Iterable<[string, ModuleLink]>,
    other: ReadonlyMap<string, ModuleLink>,
  ): void => {
    for (const [key, { from, to }] of links) {
      if (other.has(key) || known.has(key)) continue;
      const isExplained =
        type === 'add-link'
          ? extraModules.has(from) || extraModules.has(to)
          : !after.modules.has(from) || !after.modules.has(to);
      if (!isExplained) result.extra.push({ type, from, to });
    }
  };
  addExtraLinks('add-link', after.links, before.links);
  addExtraLinks('remove-link', before.links, after.links);
  for (const [type, links, other] of [
    ['add-link', uses, oldUses],
    ['remove-link', oldUses, uses],
  ] as const) {
    for (const [key, { from, to }] of links) {
      const link = linkKey(from, folderOf(to) ?? '');
      if (other.has(key) || known.has(key) || whole.has(link) || !exact.has(link)) continue;
      result.extra.push({ type, from, to });
    }
  }

  sortItems(result.done);
  sortItems(result.missing);
  sortItems(result.extra);
  return result;
}

export const isPlanMet = ({ missing, different, extra }: PlanComparison): boolean =>
  missing.length + different.length + extra.length === 0;
