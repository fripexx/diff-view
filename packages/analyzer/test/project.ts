import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Edge, Graph } from '@archview/core';
import { onTestFinished } from 'vitest';
import { scan } from '../src/index.js';

/** Writes files to a temporary folder that is removed after the test. */
export function createProject(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'archview-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

export const scanFiles = (files: Record<string, string>): Graph => scan(createProject(files));

const withoutKind = (id: string): string => id.replace(/^\w+:/, '');

/** `from -> to` for every edge. */
export const links = (edges: Edge[]): string[] =>
  edges.map((edge) => `${withoutKind(edge.from)} -> ${withoutKind(edge.to)}`);

export const filePaths = (graph: Graph): string[] =>
  graph.nodes.filter((node) => node.kind === 'file').map((node) => node.path);

export const excludedPaths = (graph: Graph): string[] => graph.excluded.map((item) => item.path);
