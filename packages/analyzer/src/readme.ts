import { createHash } from 'node:crypto';

const README = /(?:^|\/)readme\.md$/i;
/** More would not be a description any more. */
const MAX_LENGTH = 2000;

export const isReadme = (path: string): boolean => README.test(path);

/** Content hash with normalised line ends. */
export const hashOf = (source: string): string =>
  createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

/** Leaves the words of one paragraph; what is inside of backticks is not markup. */
function toPlainText(paragraph: string): string {
  const parts = paragraph.split(/(`+)([\s\S]*?[^`])\1(?!`)/);
  let text = '';
  // Every match adds two items after the plain text: the backticks and the code.
  for (let at = 0; at < parts.length; at += 3) {
    text += (parts[at] ?? '')
      .replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g, '')
      .replace(/\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
      .replace(/<(https?:[^>\s]+)>/g, '$1')
      .replace(/<\/?[a-z][^>]*>/gi, '')
      .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/gs, '$2')
      .replace(/(?<![\w\\*])\*(?=\S)([^*]+?)(?<=\S)\*(?![\w*])/g, '$1')
      .replace(/(?<![\p{L}\p{N}_\\])_(?=\S)([^_]+?)(?<=\S)_(?![\p{L}\p{N}_])/gu, '$1')
      .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
      .replace(/\\([!-/:-@[-`{-~])/g, '$1');
    text += parts[at + 2] ?? '';
  }
  return text.replace(/\s+/g, ' ').trim();
}

const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
/** Lists, quotes, tables, rules and indented code: text, but not a paragraph. */
const OTHER_BLOCK = /^(?: {0,3}(?:[-*+]\s|\d+[.)]\s|>|\|)| {4}|\t| {0,3}(?:[-*_] *){3,}$)/;

interface Block {
  type: 'heading' | 'text' | 'other';
  text: string;
}

function* readBlocks(markdown: string): Generator<Block> {
  let fence: string | null = null;
  let lines: string[] = [];
  const take = (type: Block['type'] = OTHER_BLOCK.test(lines[0] ?? '') ? 'other' : 'text'): Block => {
    const text = lines.join('\n');
    lines = [];
    return { type, text };
  };
  for (const line of markdown.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = null;
    } else if (lines.length > 0 && /^ {0,3}(?:=+|-+)\s*$/.test(line) && !OTHER_BLOCK.test(lines[0]!)) {
      // The underlined kind of a heading.
      yield take('heading');
    } else if (mark !== undefined || HEADING.test(line) || line.trim() === '') {
      if (lines.length > 0) yield take();
      if (mark !== undefined) fence = mark;
      else if (line.trim() !== '') yield { type: 'heading', text: line };
    } else lines.push(line);
  }
  if (lines.length > 0) yield take();
}

/**
 * The first paragraph after the heading as plain text, or the very first one when none follows a
 * heading. Null when the file has no paragraph: nothing is made up instead.
 */
export function firstParagraph(markdown: string): string | null {
  const source = markdown
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  let early: string | null = null;
  let isAfterHeading = false;
  for (const { type, text } of readBlocks(source)) {
    if (type === 'heading') isAfterHeading = true;
    if (type !== 'text') continue;
    // A block of badges has no words of its own.
    const found = toPlainText(text);
    if (found === '') continue;
    if (isAfterHeading) return cut(found);
    early ??= found;
  }
  return early === null ? null : cut(early);
}

const cut = (text: string): string =>
  text.length <= MAX_LENGTH ? text : `${text.slice(0, MAX_LENGTH - 1)}…`;
