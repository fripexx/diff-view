import type { OpenedReview } from '@archview/analyzer';
import { indexModules, type Graph } from '@archview/core';
import { z } from 'zod';
import type { ScreenView } from '../http/contract.js';

const name = z.string().min(1).max(500);

/** What can be asked of an open screen: only how it looks, never the draft or files. */
export const screenViewSchema = z
  .strictObject({
    view: z
      .enum(['tree', 'floors', 'scheme', '2d', '3d'])
      .optional()
      .describe(
        'tree: 3D tree; floors: the same blocks flat, in rows by layers; scheme: cards of modules by layers, with descriptions and with every element of the shared layer. 3d and 2d are old names of tree and floors',
      ),
    mode: z.enum(['review', 'design']).optional().describe('Compare branches, or the draft'),
    links: z
      .enum(['all', 'usual'])
      .optional()
      .describe('All links, or only those that matter for the highlight'),
    highlight: z
      .enum(['changes', 'violations', 'dead-ends'])
      .optional()
      .describe('dead-ends: code that the application never reaches; only in review'),
    direction: z
      .enum(['right', 'left', 'down', 'up'])
      .optional()
      .describe(
        'Where allowed links of the scheme go, from the layer app to shared: right is usual; down and up put layers in rows. Changes only the view "scheme"',
      ),
    weight: z
      .enum(['on', 'off'])
      .optional()
      .describe(
        'on: a card of the scheme is the higher, the more lines of code it has. Changes only the view "scheme"',
      ),
    module: name
      .nullable()
      .optional()
      .describe('Module to select, like "features/share"; null selects nothing'),
    file: name.optional().describe('File to open in the panel, like "src/app/index.ts"'),
  })
  .refine((view) => Object.values(view).some((value) => value !== undefined), {
    error: 'Не сказано, що показати',
  })
  .refine(({ mode, highlight }) => mode !== 'design' || highlight !== 'dead-ends', {
    path: ['highlight'],
    error: 'Тупики видно лише в ревʼю',
  }) satisfies z.ZodType<ScreenView, unknown>;

/** The same as an address, for a screen that is not open yet. */
export function addressOf(url: string, view: ScreenView): string {
  const address = new URL(url);
  for (const [key, value] of Object.entries(view)) {
    if (typeof value === 'string') address.searchParams.set(key, value);
  }
  return address.href;
}

export interface KnownGraph {
  graph: Graph;
  layers: OpenedReview['config']['preset']['layers'];
}

/** The first name that none of the graphs has. */
export function findUnknown(
  { module, file }: ScreenView,
  graphs: () => Iterable<KnownGraph>,
): string | null {
  const wanted = new Set([module, file].filter((item) => typeof item === 'string'));
  if (wanted.size === 0) return null;
  for (const { graph, layers } of graphs()) {
    if (typeof module === 'string' && indexModules(graph, layers).modules.has(module)) {
      wanted.delete(module);
    }
    if (graph.nodes.some((node) => node.kind === 'file' && node.path === file)) {
      wanted.delete(file!);
    }
    if (wanted.size === 0) return null;
  }
  return [...wanted][0] ?? null;
}
