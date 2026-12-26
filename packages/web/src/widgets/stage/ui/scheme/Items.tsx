import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { memo, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { STATUS_WORDS, StatusMark } from '@/entities/review';
import { classNames, plural } from '@/shared/lib';
import type { ItemLook, SchemeItem, SchemeRow } from '@/shared/scheme';
import { Icon } from '@/shared/ui';
import { useLook } from './look';

export type ItemNode = Node<{ item: SchemeItem }, 'card' | 'frame'>;
export type RowNode = Node<{ row: SchemeRow; isLast: boolean }, 'row'>;
export type SchemeNode = ItemNode | RowNode;

function useItem(id: string): { className: string; look: ItemLook | undefined } {
  const look = useLook(useShallow((state) => state.items.get(id)));
  const className = classNames(
    look?.mark,
    look?.isSelected ? 'sel' : look?.isBad && 'bad',
    look && !look.isLit && 'dim',
    look && !look.isShown && 'off',
  );
  return { className, look };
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

/** The library finds the ends of links by them. */
function Ends() {
  return (
    <>
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
    </>
  );
}

function About({ item: { description } }: { item: SchemeItem }) {
  return (
    <span className={classNames('ds', description.isGuess && 'no')}>{description.text}</span>
  );
}

const Card = memo(function Card({ data: { item } }: NodeProps<ItemNode>) {
  const { className, look } = useItem(item.id);
  return (
    <>
      <div className={`cd ${className}`} style={colorOf(item)} title={item.title}>
        <span className="ic">
          <Icon name={item.icon} />
        </span>
        <b>{breakable(item.label)}</b>
        <Mark look={look} />
        <About item={item} />
        <span className="ft">
          <span>{item.description.source}</span>
          <span className="vl">{look?.isTold && look.mark !== 'moved' ? item.change : item.figure}</span>
        </span>
      </div>
      <Ends />
    </>
  );
});

const Frame = memo(function Frame({ data: { item } }: NodeProps<ItemNode>) {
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
          <small>{plural(count, 'елемент', 'елементи', 'елементів')}</small>
        </b>
        <Mark look={look} />
        <About item={item} />
      </div>
      <Ends />
    </>
  );
});

const Row = memo(function Row({ data: { row, isLast } }: NodeProps<RowNode>) {
  const { className, look } = useItem(row.id);
  return (
    <>
      <div className={`cd rw ${isLast ? 'end ' : ''}${className}`} title={row.title}>
        <span className="fi">
          <Icon name={row.icon} className={row.icon === 'file' ? 'i-' : 'dir'} />
        </span>
        <b>{row.label}</b>
        <Mark look={look} />
        <span className="vl">{row.figure}</span>
      </div>
      <Ends />
    </>
  );
});

export const nodeTypes = { card: Card, frame: Frame, row: Row };
