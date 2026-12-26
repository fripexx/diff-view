import { isAbsolute, relative, resolve } from 'node:path';
import { isSourceFile, isTestFile, readWorking, type WorkingOptions } from '@archview/analyzer';
import { ancestry, nodeId } from '@archview/core';
import { z } from 'zod';
import { tellViolation } from './answers.js';

/** The part of the message that matters here. https://code.claude.com/docs/en/hooks */
const inputSchema = z.object({
  cwd: z.string(),
  tool_input: z.object({ file_path: z.string() }),
});

/** At most this many are told at once: the first ones usually explain the rest. */
const MAX_TOLD = 8;

/**
 * Answers a PostToolUse event of Claude Code. The result is the reason to give to the agent, or
 * null when the edited file breaks nothing new. Violations that the base branch has already, and
 * those of other files, are not mentioned.
 */
export function checkEdit(
  event: unknown,
  { path, ...options }: WorkingOptions & { path?: string | undefined } = {},
): string | null {
  const { cwd, tool_input: input } = inputSchema.parse(event);
  const root = resolve(path ?? cwd);
  const file = relative(root, resolve(cwd, input.file_path)).replaceAll('\\', '/');
  const isOutside = file === '' || file.startsWith('../') || isAbsolute(file);
  if (isOutside || !isSourceFile(file) || isTestFile(file)) return null;

  const { head, config, violations } = readWorking(root, options);
  const nodes = new Map(head.nodes.map((node) => [node.id, node]));
  const id = nodeId('file', file);
  if (!nodes.has(id)) return null;
  const own = new Set(ancestry(nodes, id).map((node) => node.id));
  const found = violations.current
    .filter((item) => item.status === 'new' && item.violation.exception === undefined)
    .map((item) => item.violation)
    .filter((violation) =>
      violation.type === 'import'
        ? violation.from === id || violation.to === id
        : violation.members.some((member) => own.has(member)),
    );
  if (found.length === 0) return null;

  const lines = found.slice(0, MAX_TOLD).map((violation) => {
    const { rule, severity, where, why } = tellViolation(violation, config);
    return `- [${severity}] ${rule}: ${where}\n  ${why}`;
  });
  const rest = found.length - lines.length;
  return [
    `Diff View: ${file} breaks architecture rules that the base branch does not break.`,
    ...lines,
    ...(rest > 0 ? [`- and ${rest} more`] : []),
    'Fix errors now, before other work. If the rule should not apply here, ask the person.',
  ].join('\n');
}

/** What Claude Code reads from the output of the hook. */
export const toHookOutput = (reason: string): string =>
  JSON.stringify({ decision: 'block', reason });
