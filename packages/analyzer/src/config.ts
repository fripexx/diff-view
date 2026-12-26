import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { severitySchema, type Rule, type RuleException } from '@archview/core';
import { z } from 'zod';
import { CUSTOM_PRESET, findPreset, fsdPreset, type ArchitecturePreset } from './preset.js';
import { parseYaml, yamlError } from './yaml.js';

export const CONFIG_FILE = 'architecture.yaml';

export interface ArchitectureConfig {
  preset: ArchitecturePreset;
  /** Rules of the preset with the severities from the config. */
  rules: Rule[];
  exceptions: RuleException[];
  /** Files and folders that start the application, for projects where it cannot be recognised. */
  entries: string[];
}

const text = z.string().trim().min(1);

const configSchema = z.strictObject({
  preset: text.optional(),
  /** From the top one down; only for `preset: custom`. */
  layers: z.array(text).nullish(),
  entries: z.array(text).nullish(),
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

export const presetConfig = (preset: ArchitecturePreset): ArchitectureConfig => ({
  preset,
  rules: preset.rules,
  exceptions: [],
  entries: [],
});

const cleanPath = (path: string): string =>
  path.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');

/** Reads the config; without the file, the defaults of FSD apply. Throws one readable error. */
export function loadConfig(file: string): ArchitectureConfig {
  if (!existsSync(file)) return presetConfig(fsdPreset);
  const fail = (problems: string[]): never => {
    throw yamlError(basename(file), problems);
  };
  const data = parseYaml(basename(file), readFileSync(file, 'utf8'), configSchema);
  const { preset: name = fsdPreset.name, layers, rules, exceptions, entries } = data;
  if (layers && name !== CUSTOM_PRESET) fail([`layers: лише для preset: ${CUSTOM_PRESET}`]);
  let preset: ArchitecturePreset;
  try {
    preset = findPreset(name, layers);
  } catch (error) {
    return fail([`preset: ${(error as Error).message}`]);
  }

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
    entries: (entries ?? []).map(cleanPath),
    rules: preset.rules.map((rule) => ({ ...rule, severity: rules?.[rule.id] ?? rule.severity })),
    exceptions: (exceptions ?? []).map(({ rule, from, to, reason }) => ({
      rule,
      ...(from === undefined ? {} : { from: cleanPath(from) }),
      ...(to === undefined ? {} : { to: cleanPath(to) }),
      reason,
    })),
  };
}
