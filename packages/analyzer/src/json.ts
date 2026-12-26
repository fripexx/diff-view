import { existsSync, readFileSync } from 'node:fs';

/** Drops comments and trailing commas, leaving string contents alone. */
export function stripJsonComments(text: string): string {
  const keepStrings = (_match: string, string: string | undefined): string => string ?? '';
  return text
    .replace(/^\uFEFF/, '')
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, keepStrings)
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, keepStrings);
}

export type JsonObject = Record<string, unknown>;

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Null when the file is missing; throws when it is there but broken. */
export function readJsonObject(file: string): JsonObject | null {
  if (!existsSync(file)) return null;
  const value: unknown = JSON.parse(stripJsonComments(readFileSync(file, 'utf8')));
  if (!isObject(value)) throw new Error('expected a JSON object');
  return value;
}
