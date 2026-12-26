import type { DiffLine, ImportSite } from '@archview/analyzer';
import type { FileData } from '@archview/server';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { WidenButton } from '@/features/resize-panel';
import { classNames, highlight, inLines, type Token } from '@/shared/lib';

/** Unchanged lines kept around a change. */
const CONTEXT = 4;
const MARKS = { added: '+ ', removed: '− ', same: '  ' } as const;
const TOKEN_CLASSES = { comment: 'c', string: 's', keyword: 'y', number: 'd' } as const;

interface NumberedLine {
  type: DiffLine['type'];
  /** Numbers from 1; null on the side that does not have the line. */
  base: number | null;
  head: number | null;
}

/** Folded lines between two changes. */
interface Gap {
  from: number;
  lines: NumberedLine[];
}

function numberLines(lines: DiffLine[]): NumberedLine[] {
  let base = 0;
  let head = 0;
  return lines.map(({ type }) => ({
    type,
    base: type === 'added' ? null : ++base,
    head: type === 'removed' ? null : ++head,
  }));
}

/** Leaves the changes with a few lines around; the rest is folded. */
function fold(lines: NumberedLine[]): (NumberedLine | Gap)[] {
  const near = new Set<number>();
  for (const [index, { type }] of lines.entries()) {
    if (type === 'same') continue;
    for (let at = index - CONTEXT; at <= index + CONTEXT; at += 1) near.add(at);
  }
  const result: (NumberedLine | Gap)[] = [];
  for (const [index, line] of lines.entries()) {
    const last = result.at(-1);
    if (near.has(index)) result.push(line);
    else if (last && 'from' in last) last.lines.push(line);
    else result.push({ from: index, lines: [line] });
  }
  return result;
}

interface CodeViewProps {
  data: FileData;
  isDiff: boolean;
  /** Paths of files that must not be imported here. */
  forbidden: ReadonlySet<string>;
  /** Null when a path leads to no file of the graph. */
  onOpen: (path: string) => (() => void) | null;
}

export function CodeView({ data, isDiff, forbidden, onOpen }: CodeViewProps) {
  const { base, head, lines } = data;
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const [copied, setCopied] = useState(false);
  const code = useRef<HTMLPreElement>(null);
  const tokens = useMemo(
    () => ({ base: highlight(base?.text ?? ''), head: highlight(head?.text ?? '') }),
    [base, head],
  );
  const numbered = useMemo(() => numberLines(lines), [lines]);
  const isGone = head === null;
  const isWholeNew = base === null;
  const shown: (NumberedLine | Gap)[] = isDiff
    ? fold(numbered)
    : numbered.filter((line) => isGone || line.type !== 'removed');

  const importAt = (line: NumberedLine): ImportSite | undefined => {
    const [version, at] = line.head === null ? [base, line.base] : [head, line.head];
    return version?.imports.find((site) => at !== null && site.line <= at && at <= site.endLine);
  };
  const isForbidden = (line: NumberedLine): boolean => {
    const site = line.head === null ? undefined : importAt(line);
    return site !== undefined && forbidden.has(site.to);
  };

  // Opens where there is something to see: a violation in the code, a change in the diff.
  useLayoutEffect(() => {
    const mark = code.current?.querySelector(isDiff ? '.p, .m' : '.v, .p');
    if (mark && mark.getBoundingClientRect().bottom > innerHeight) mark.scrollIntoView({ block: 'center' });
  }, [data, isDiff]);

  const copy = (): void => {
    void navigator.clipboard.writeText((head ?? base)?.text ?? '').then(() => setCopied(true));
  };

  const renderToken = ({ type, text }: Token, index: number, site: ImportSite | undefined) => {
    if (type === 'text') return text;
    const className = TOKEN_CLASSES[type];
    const open = site && text.slice(1, -1) === site.specifier ? onOpen(site.to) : null;
    if (!open) {
      return (
        <span key={index} className={className}>
          {text}
        </span>
      );
    }
    return (
      <button key={index} className={className} title={`Відкрити ${site?.to}`} onClick={open}>
        {text}
      </button>
    );
  };

  const renderLine = (line: NumberedLine) => {
    const { type } = line;
    const own = line.head === null ? tokens.base[(line.base ?? 1) - 1] : tokens.head[line.head - 1];
    const site = importAt(line);
    const isMarked = isDiff || !isWholeNew;
    return (
      <span
        key={`${line.base} ${line.head}`}
        className={classNames(
          type === 'removed' && isDiff && 'm',
          type === 'added' && isMarked && 'p',
          isForbidden(line) && 'v',
        )}
      >
        {isDiff && <i>{line.base}</i>}
        <i>{isDiff || !isGone ? line.head : line.base}</i>
        <code>
          {isDiff && MARKS[type]}
          {own?.map((token, index) => renderToken(token, index, site))}
        </code>
      </span>
    );
  };

  const hasForbidden = numbered.some(isForbidden);
  return (
    <>
      <div className="src">
        <div>
          <span>{isDiff ? 'Що змінила гілка' : inLines(shown.length)}</span>
          <button className="btn" onClick={copy}>
            {copied ? 'Скопійовано' : 'Скопіювати'}
          </button>
          <WidenButton />
        </div>
        <pre ref={code} tabIndex={0} aria-label={`Код файлу ${(head ?? base)?.path}`}>
          {shown.map((line) => {
            if (!('from' in line)) return renderLine(line);
            if (opened.has(line.from)) return line.lines.map(renderLine);
            return (
              <button
                key={`gap ${line.from}`}
                className="gap"
                onClick={() => setOpened(new Set([...opened, line.from]))}
              >
                Показати ще {inLines(line.lines.length)} без змін
              </button>
            );
          })}
        </pre>
      </div>
      <p className="note code-note">
        {isGone && 'Файл видалено в цій гілці, це його попередній код. '}
        {hasForbidden && 'Червоним позначено імпорт, який порушує правило. '}
        Шлях в імпорті можна натиснути.
      </p>
    </>
  );
}
