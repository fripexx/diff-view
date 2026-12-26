import { parseDocument } from 'yaml';
import type { z } from 'zod';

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

/** One readable error for everything that is wrong in a file. */
export const yamlError = (name: string, problems: string[]): Error =>
  new Error(`Помилки в ${name}:\n${problems.map((item) => `  ${item}`).join('\n')}`);

export function parseYaml<T extends z.ZodType>(name: string, text: string, schema: T): z.output<T> {
  const document = parseDocument(text);
  if (document.errors.length > 0) {
    throw yamlError(
      name,
      document.errors.map((error) => error.message.split('\n')[0] ?? error.message),
    );
  }
  const parsed = schema.safeParse(document.toJS() ?? {}, { reportInput: true });
  if (parsed.success) return parsed.data;
  throw yamlError(
    name,
    parsed.error.issues.map((issue) =>
      [issue.path.join('.'), explain(issue)].filter(Boolean).join(': '),
    ),
  );
}
