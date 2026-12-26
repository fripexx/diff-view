import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { severitySchema, type Rule, type RuleException } from '@archview/core';
import { parseDocument } from 'yaml';
import { z } from 'zod';
import { fsdPreset, presets, type ArchitecturePreset } from './preset.js';

export const CONFIG_FILE = 'architecture.yaml';

export interface ArchitectureConfig {
  preset: ArchitecturePreset;
  /** Rules of the preset with the severities from the config. */
  rules: Rule[];
  exceptions: RuleException[];
}

const text = z.string().trim().min(1);

const configSchema = z.strictObject({
  preset: text.optional(),
  rules: z.record(z.string(), severitySchema).nullish(),
  exceptions: z
    .array(
      z
        .strictObject({ rule: text, from: text.optional(), to: text.optional(), reason: text })
        .refine((item) => item.from !== undefined || item.to !== undefined, {
          params: { message: 'вкажи from, to або обидва' },
        }),
    )
    .nullish(),
});

const TYPES: Record<string, string> = {
  string: 'текст',
  array: 'список',
  object: 'набір полів',
  record: 'набір полів',
};

function explain(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'unrecognized_keys':
      return `невідомі поля: ${issue.keys.join(', ')}`;
    case 'invalid_value':
      return `дозволено лише ${issue.values.join(', ')}`;
    case 'invalid_type':
      return issue.input === undefined
        ? "обов'язкове поле"
        : `очікується ${TYPES[issue.expected] ?? issue.expected}`;
    case 'too_small':
      return 'не може бути порожнім';
    case 'custom':
      return String(issue.params?.['message'] ?? issue.message);
    default:
      return issue.message;
  }
}

export const presetConfig = (preset: ArchitecturePreset): ArchitectureConfig => ({
  preset,
  rules: preset.rules,
  exceptions: [],
});

const cleanPath = (path: string): string =>
  path.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');

/** Reads the config; without the file, the defaults of FSD apply. Throws one readable error. */
export function loadConfig(file: string): ArchitectureConfig {
  if (!existsSync(file)) return presetConfig(fsdPreset);
  const fail = (problems: string[]): never => {
    throw new Error(`Помилки в ${basename(file)}:\n${problems.map((item) => `  ${item}`).join('\n')}`);
  };

  const document = parseDocument(readFileSync(file, 'utf8'));
  if (document.errors.length > 0) {
    fail(document.errors.map((error) => error.message.split('\n')[0] ?? error.message));
  }
  const parsed = configSchema.safeParse(document.toJS() ?? {}, { reportInput: true });
  if (!parsed.success) {
    return fail(
      parsed.error.issues.map((issue) =>
        [issue.path.join('.'), explain(issue)].filter(Boolean).join(': '),
      ),
    );
  }

  const { preset: name = fsdPreset.name, rules, exceptions } = parsed.data;
  const preset = presets.get(name);
  if (!preset) return fail([`preset: немає набору «${name}», є: ${[...presets.keys()].join(', ')}`]);

  const known = preset.rules.map((rule) => rule.id);
  const unknown = (path: string, id: string): string[] =>
    known.includes(id) ? [] : [`${path}: немає правила «${id}», є: ${known.join(', ')}`];
  const problems = [
    ...Object.keys(rules ?? {}).flatMap((id) => unknown(`rules.${id}`, id)),
    ...(exceptions ?? []).flatMap((item, index) => unknown(`exceptions.${index}.rule`, item.rule)),
  ];
  if (problems.length > 0) fail(problems);

  return {
    preset,
    rules: preset.rules.map((rule) => ({ ...rule, severity: rules?.[rule.id] ?? rule.severity })),
    exceptions: (exceptions ?? []).map(({ rule, from, to, reason }) => ({
      rule,
      ...(from === undefined ? {} : { from: cleanPath(from) }),
      ...(to === undefined ? {} : { to: cleanPath(to) }),
      reason,
    })),
  };
}
