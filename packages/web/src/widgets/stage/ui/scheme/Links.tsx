import {
  ViewportPortal,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import { memo, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { classNames } from '@/shared/lib';
import { widthOf, type Box, type Route, type SchemeLink } from '@/shared/scheme';
import { useExplore } from '@/features/explore';
import { useLook } from './look';

export type LinkEdge = Edge<{ link: SchemeLink; route: Route }, 'link'>;

const Link = memo(function Link({ id, data }: EdgeProps<LinkEdge>) {
  const look = useLook(useShallow((state) => state.links.get(id)));
  if (!look?.isShown || !data) return null;
  const { link, route } = data;
  const isKey = look.tone !== null;
  const name = classNames(
    ...['eg', look.tone, isKey && 'key', look.isOn && 'on', look.isDim && 'dim'],
  );
  return (
    <g className={name} style={{ '--w': widthOf(link) } as CSSProperties}>
      <path className="ed" d={route.line} />
      <path className="hd" d={route.tip} />
    </g>
  );
});

export const edgeTypes = { link: Link };

/** Follows the pointer; red when the link would break a rule. */
export function DrawnLine({ fromX, fromY, toX, toY, toNode }: ConnectionLineComponentProps) {
  const isBad = useLook(({ linking }) => linking?.targets?.get(toNode?.id ?? '') === false);
  // A link to a card on the left ends at its right side, as the finished one will.
  const isBack = toNode !== null && toNode.internals.positionAbsolute.x < fromX;
  const endX = isBack ? toNode.internals.positionAbsolute.x + (toNode.measured.width ?? 0) : toX;
  const bend = Math.max(50, Math.abs(endX - fromX) * 0.5);
  return (
    <path
      className={classNames('drawn', isBad && 'bad')}
      d={`M${fromX} ${fromY}C${fromX + bend} ${fromY} ${endX + (isBack ? bend : -bend)} ${toY} ${endX} ${toY}`}
    />
  );
}

/** Names of links stand above all lines. */
export function Labels() {
  const labels = useLook((state) => state.labels);
  return (
    <ViewportPortal>
      <svg className="lbs" aria-hidden="true">
        {labels.map(({ id, text, tone, x, y }) => (
          <text key={id} x={x} y={y} className={tone ?? ''}>
            {text}
          </text>
        ))}
      </svg>
    </ViewportPortal>
  );
}

/** A dashed line to the left with a bar at its end: from here nobody uses the code. */
export function Cuts({ boxes }: { boxes: ReadonlyMap<string, Box> }) {
  const items = useLook((state) => state.items);
  return (
    <ViewportPortal>
      <svg className="lbs stubs" aria-hidden="true">
        {[...items].map(([id, look]) => {
          const box = look.isCut ? boxes.get(id) : undefined;
          if (!box) return null;
          const [x, y] = [box.x, box.y + box.height / 2];
          return (
            <g key={id}>
              <path className="d" d={`M${x} ${y}h-34`} />
              <path d={`M${x - 34} ${y - 9}v18`} />
              <text x={x - 34} y={y - 14}>
                обрив
              </text>
            </g>
          );
        })}
      </svg>
    </ViewportPortal>
  );
}

const DEAD_LINES = [
  ['var(--ink-soft)', 'імпорт', ''],
  ['var(--heat-2)', 'звʼязок тупика', ''],
  ['var(--heat-3)', 'обрив', 'cut'],
] as const;

const LINES = [
  ['var(--ink-soft)', 'імпорт', ''],
  ['var(--added)', 'новий', ''],
  ['var(--removed)', 'прибраний', 'da'],
  ['var(--moved)', 'переміщення', 'da'],
  ['var(--violation)', 'порушення', ''],
] as const;

export function LinesKey() {
  const isDead = useExplore((state) => state.lens === 'dead');
  return (
    <div className="lines" aria-hidden="true">
      {(isDead ? DEAD_LINES : LINES).map(([color, title, style]) => (
        <span key={title} style={{ '--e': color } as CSSProperties}>
          <i className={style} />
          {title}
        </span>
      ))}
    </div>
  );
}
