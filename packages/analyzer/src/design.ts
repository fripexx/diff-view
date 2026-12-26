import {
  buildGraph,
  nodeId,
  planSchema,
  type Graph,
  type Operation,
  type Plan,
} from '@archview/core';
import { stringify } from 'yaml';
import type { ArchitecturePreset } from './preset.js';
import { parseYaml } from './yaml.js';

/** The base of a project from scratch: layers without anything in them. */
export function emptyProject(preset: ArchitecturePreset, name: string): Graph {
  const [first] = preset.layers;
  // A top layer without slices is a module itself, so it has to be planned like the others.
  const layers = preset.layers.filter(
    (layer) => (layer !== first || layer.sliced) && layer.isDeprecated !== true,
  );
  return buildGraph({
    project: { name, preset: preset.name, sourceRoot: 'src' },
    containers: layers.map((layer) => ({
      ...{ id: nodeId('layer', `src/${layer.name}`), kind: 'layer' as const },
      ...{ name: layer.name, parent: null, path: `src/${layer.name}` },
    })),
    ...{ files: [], imports: [], tests: [], externals: [], unresolved: [] },
    ...{ skippedImports: [], excluded: [], warnings: [] },
    usage: {
      ...{ starts: [], outside: [], links: [], untraced: [] },
      entries: first?.sliced === false ? [{ source: 'layer', path: `src/${first.name}` }] : [],
    },
  });
}

/** First steps of a new project; like any others, they can be undone. */
export const starterOperations = (preset: ArchitecturePreset): Operation[] =>
  preset.starter.map((module) => ({ type: 'add-module', module }));

const HEADER = ` План архітектури з Diff View. Опис полів: docs/spec.md`;

/** Text of spec.yaml. Empty lists are left out. */
export function formatPlan(plan: Plan): string {
  const fields = Object.entries(plan).filter(
    ([, value]) => !(Array.isArray(value) && value.length === 0),
  );
  const add = plan.add.map(({ depends_on, ...item }) => ({
    ...item,
    ...(depends_on.length === 0 ? {} : { depends_on }),
  }));
  const text = stringify(
    { ...Object.fromEntries(fields), ...(add.length === 0 ? {} : { add }) },
    { lineWidth: 0 },
  );
  return `#${HEADER}\n${text}`;
}

/** Throws one readable error when something is wrong. */
export const parsePlan = (text: string, name = 'spec.yaml'): Plan =>
  parseYaml(name, text, planSchema);
