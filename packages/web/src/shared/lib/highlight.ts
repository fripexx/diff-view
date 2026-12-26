export interface Token {
  type: 'text' | 'comment' | 'string' | 'keyword' | 'number';
  text: string;
}

const PATTERN = new RegExp(
  [
    String.raw`(\/\/.*|\/\*[\s\S]*?(?:\*\/|$))`,
    String.raw`('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|` + '`(?:[^`\\\\]|\\\\[\\s\\S])*(?:`|$))',
    String.raw`(?<![\p{L}\p{N}_$.])(import|export|from|const|let|var|function|return|async|await|if|else|for|while|switch|case|break|continue|default|new|typeof|type|interface|enum|extends|implements|class|constructor|throw|try|catch|finally|as|satisfies|in|of|super|this|null|undefined|true|false|void|delete|yield|static|readonly|private|public|protected)(?![\p{L}\p{N}_$])`,
    String.raw`(?<![\p{L}\p{N}_$])(\d[\d_]*(?:\.\d+)?)(?![\p{L}\p{N}_$])`,
  ].join('|'),
  'gu',
);
const TYPES = ['comment', 'string', 'keyword', 'number'] as const;

/** Tokens of every line. Comments and templates may span lines, so the text is read as a whole. */
export function highlight(text: string): Token[][] {
  const lines: Token[][] = [[]];
  const push = (type: Token['type'], value: string): void => {
    for (const [index, part] of value.split('\n').entries()) {
      if (index > 0) lines.push([]);
      if (part !== '') lines.at(-1)?.push({ type, text: part });
    }
  };
  let at = 0;
  for (const match of text.matchAll(PATTERN)) {
    push('text', text.slice(at, match.index));
    const type = TYPES[match.slice(1).findIndex((group) => group !== undefined)] ?? 'text';
    push(type, match[0]);
    at = match.index + match[0].length;
  }
  push('text', text.slice(at));
  return lines;
}
