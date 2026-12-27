import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { createContext, memo, use, type CSSProperties, type MouseEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { STATUS_WORDS, StatusMark } from '@/entities/review';
import { editDraft } from '@/features/edit-draft';
import { useExplore } from '@/features/explore';
import { classNames, inLines, plural, signed } from '@/shared/lib';
import type { Direction, ItemLook, SchemeItem, SchemeRow } from '@/shared/scheme';
import { Icon } from '@/shared/ui';
import { useLook } from './look';

export type ItemNode = Node<
  { item: SchemeItem; lines: number | null; canStart: boolean },
  'card' | 'frame'
>;
export type RowNode = Node<{ row: SchemeRow; lines: number | null; isLast: boolean }, 'row'>;
export type SchemeNode = ItemNode | RowNode;

function useItem(id: string): { className: string; look: ItemLook | undefined } {
  const look = useLook(useShallow((state) => state.items.get(id)));
  const aim = useLook(({ linking }) => {
    if (linking === null) return null;
    if (linking.from === id) return 'from';
    if (linking.targets === null) return null;
    const isAllowed = linking.targets.get(id);
    return isAllowed === undefined ? 'shut' : isAllowed ? 'open' : 'broken';
  });
  const className = classNames(
    ...[look?.mark, aim],
    look?.isSelected ? 'sel' : look?.isBad && 'bad',
    look && !look.isLit && 'dim',
    look && !look.isShown && 'off',
  );
  return { className, look };
}

/** A strip in the colour of the dead end; only an outline when it may be none. */
const stripOf = (
  look: ItemLook | undefined,
  { dead }: Pick<SchemeItem | SchemeRow, 'dead'>,
): { className: string; style: CSSProperties } => {
  if (look?.dead == null) return { className: '', style: {} };
  return {
    className: classNames('dead', dead?.isMaybe && 'maybe'),
    style: { '--c': `var(--heat-${look.dead})` } as CSSProperties,
  };
};

/** What stands on the right; with dead ends highlighted, only a word about them. */
function Figure({ dead, children }: Pick<SchemeItem | SchemeRow, 'dead'> & { children: string }) {
  const isDead = useExplore((state) => state.lens === 'dead');
  return (
    <span className={classNames('vl', isDead && dead?.isTag && 't')}>
      {isDead ? dead?.word : children}
    </span>
  );
}

/** The same sign as in the lists of the panel. */
function Mark({ look }: { look: ItemLook | undefined }) {
  const status = look?.mark === 'was' ? 'moved' : look?.mark;
  return (
    <span className="mk">
      {look?.isTold === true && status != null && (
        <span title={STATUS_WORDS[status]}>
          <StatusMark status={status} />
        </span>
      )}
    </span>
  );
}

const colorOf = ({ color }: SchemeItem): CSSProperties =>
  ({ '--kc': `var(--kind-${color})` }) as CSSProperties;

/** Long names may break where a person would break them. */
const breakable = (name: string): string => name.replace(/[-/]|(?<=[a-z])(?=[A-Z])/g, '$&\u200B');

export const DirectionContext = createContext<Direction>('right');

/** Sides where links come in and go out. */
const SIDES = {
  right: [Position.Left, Position.Right],
  left: [Position.Right, Position.Left],
  down: [Position.Top, Position.Bottom],
  up: [Position.Bottom, Position.Top],
} as const;

interface EndsProps {
  id: string;
  /** A new link may be drawn from here. */
  canStart?: boolean;
}

/** The library finds the ends of links by them; in design a person draws links from where they go out. */
function Ends({ id, canStart = false }: EndsProps) {
  const [enter, leave] = SIDES[use(DirectionContext)];
  return (
    <>
      <Handle type="target" position={enter} isConnectableStart={false} />
      <Handle
        type="source"
        position={leave}
        isConnectable={canStart}
        isConnectableEnd={false}
        {...(canStart && {
          title: 'Провести звʼязок: потягніть або натисніть',
          onClick: (event: MouseEvent) => {
            event.stopPropagation();
            editDraft.startLinking(id);
          },
        })}
      />
    </>
  );
}

function About({ item: { description } }: { item: SchemeItem }) {
  return (
    <span className={classNames('ds', description.isGuess && 'no')}>{description.text}</span>
  );
}

/** All lines of code, and for a changed card also how many of them have come or gone. */
function tellLines(item: SchemeItem, lines: number, look: ItemLook | undefined): string {
  if (lines === 0) return '';
  const isChanged = look?.isTold === true && look.mark === 'changed';
  const change = isChanged && item.weight ? item.weight.after - item.weight.before : 0;
  return change === 0 ? inLines(lines) : `${inLines(lines)}, ${signed(change)}`;
}

/** How many lines of text fit into a card of this height, and whether any do. */
function fitText(height: number): { className: string; style: CSSProperties } {
  return {
    className: classNames(height < 79 && 'lo', height < 74 && 'low'),
    style: {
      '--dl': Math.floor((height - 62) / 17),
      '--nl': Math.min(3, Math.max(1, Math.floor((height - 18) / 28))),
    } as CSSProperties,
  };
}

const Card = memo(function Card({ data, height = 0 }: NodeProps<ItemNode>) {
  const { item, lines, canStart } = data;
  const { className, look } = useItem(item.id);
  const strip = stripOf(look, item);
  const room = lines === null ? null : fitText(height);
  const figure = look?.isTold && look.mark !== 'moved' ? item.change : item.figure;
  return (
    <>
      <div
        className={classNames('cd', className, strip.className, room?.className)}
        style={{ ...colorOf(item), ...strip.style, ...room?.style }}
        title={item.title}
      >
        <span className="ic">
          <Icon name={item.icon} />
        </span>
        <b>{breakable(item.label)}</b>
        <Mark look={look} />
        <About item={item} />
        <span className="ft">
          <span>{item.description.source}</span>
          <Figure dead={item.dead}>
            {lines === null || item.ghost ? figure : tellLines(item, lines, look)}
          </Figure>
        </span>
      </div>
      <Ends id={item.id} canStart={canStart} />
    </>
  );
});

const Frame = memo(function Frame({ data: { item, lines, canStart } }: NodeProps<ItemNode>) {
  const { className, look } = useItem(item.id);
  const count = item.rows?.filter(({ status }) => status !== 'removed').length ?? 0;
  return (
    <>
      <div className={`gr ${className}`} style={colorOf(item)} title={item.title}>
        <span className="ic">
          <Icon name={item.icon} />
        </span>
        <b>
          {item.label}
          <small>{lines ? inLines(lines) : plural(count, 'елемент', 'елементи', 'елементів')}</small>
        </b>
        <Mark look={look} />
        <About item={item} />
      </div>
      <Ends id={item.id} canStart={canStart} />
    </>
  );
});

const Row = memo(function Row({ data: { row, lines, isLast } }: NodeProps<RowNode>) {
  const { className, look } = useItem(row.id);
  const strip = stripOf(look, row);
  return (
    <>
      <div
        className={classNames('cd rw', isLast && 'end', className, strip.className)}
        style={strip.style}
        title={row.title}
      >
        <span className="fi">
          <Icon name={row.icon} className={row.icon === 'file' ? 'i-' : 'dir'} />
        </span>
        <b>{row.label}</b>
        <Mark look={look} />
        <Figure dead={row.dead}>{lines ? inLines(lines) : row.figure}</Figure>
      </div>
      <Ends id={row.id} />
    </>
  );
});

export const nodeTypes = { card: Card, frame: Frame, row: Row };
