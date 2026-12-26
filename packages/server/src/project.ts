import { existsSync, readFileSync } from 'node:fs';
import { parsePlan } from '@archview/analyzer';
import type { Plan } from '@archview/core';
import { createDesign, type Design } from './design/design.js';
import { createReviews, type Reviews } from './http/reviews.js';

export interface ProjectOptions {
  path: string;
  /** Branch that reviews compare with and that designs start from. */
  base: string;
  config?: string;
  cacheFolder?: string;
}

export interface OpenedProject {
  reviews: Reviews;
  /** Opened on the first call, so a review alone creates no folder for drafts. */
  design: () => Design;
}

/** Reviews and the design of one repository, which share the scanned versions. */
export function openProject({ path, base, ...options }: ProjectOptions): OpenedProject {
  const reviews = createReviews(path, options);
  let design: Design | undefined;
  return {
    reviews,
    design: () =>
      (design ??= createDesign(path, { ...options, base, openCommit: reviews.openCommit })),
  };
}

/** A plan by its number in the cache, or by a path to a spec.yaml; without both, the last one. */
export function findPlan(design: Design, wanted: string | undefined): Plan {
  if (wanted !== undefined && !/^\d+$/.test(wanted)) {
    if (!existsSync(wanted)) throw new Error(`Файл плану не знайдено: ${wanted}`);
    return parsePlan(readFileSync(wanted, 'utf8'), wanted);
  }
  const last = design.plans().at(-1)?.number;
  if (wanted === undefined && last === undefined) throw new Error('Збережених планів ще немає');
  return design.readPlan(wanted === undefined ? last! : Number(wanted)).plan;
}
