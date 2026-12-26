import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { memo, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { classNames, plural } from '@/shared/lib';
import type { SchemeItem, SchemeRow } from '@/shared/scheme';
import { Icon } from '@/shared/ui';
import { useLook } from './look';

export type ItemNode = Node<{ item: SchemeItem }, 'card' | 'frame'>;
export type RowNode = Node<{ row: SchemeRow; isLast: boolean }, 'row'>;
export type SchemeNode = ItemNode | RowNode;

function useClass(id: string): string {
  const look = useLook(useShallow((state) => state.items.get(id)));
  return classNames(
    look?.isSelected && 'sel',
    look && !look.isLit && 'dim',
    look && !look.isShown && 'off',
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
  return (
    <>
      <div className={`cd ${useClass(item.id)}`} style={colorOf(item)} title={item.title}>
        <span className="ic">
          <Icon name={item.icon} />
        </span>
        <b>{breakable(item.label)}</b>
        <span className="mk" />
        <About item={item} />
        <span className="ft">
          <span>{item.description.source}</span>
          <span className="vl">{item.figure}</span>
        </span>
      </div>
      <Ends />
    </>
  );
});

const Frame = memo(function Frame({ data: { item } }: NodeProps<ItemNode>) {
  const count = item.rows?.length ?? 0;
  return (
    <>
      <div className={`gr ${useClass(item.id)}`} style={colorOf(item)} title={item.title}>
        <span className="ic">
          <Icon name={item.icon} />
        </span>
        <b>
          {item.label}
          <small>{plural(count, 'елемент', 'елементи', 'елементів')}</small>
        </b>
        <span className="mk" />
        <About item={item} />
      </div>
      <Ends />
    </>
  );
});

const Row = memo(function Row({ data: { row, isLast } }: NodeProps<RowNode>) {
  return (
    <>
      <div className={`cd rw ${isLast ? 'end ' : ''}${useClass(row.id)}`} title={row.title}>
        <span className="fi">
          <Icon name={row.icon} className={row.icon === 'file' ? 'i-' : 'dir'} />
        </span>
        <b>{row.label}</b>
        <span className="mk" />
        <span className="vl">{row.figure}</span>
      </div>
      <Ends />
    </>
  );
});

export const nodeTypes = { card: Card, frame: Frame, row: Row };
