import {
  ViewportPortal,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import { memo, use, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { classNames } from '@/shared/lib';
import {
  isInRows,
  routeCut,
  routeLink,
  routeToPoint,
  widthOf,
  type Box,
  type Route,
  type SchemeLink,
} from '@/shared/scheme';
import { useExplore } from '@/features/explore';
import { DirectionContext } from './Items';
import { useLook } from './look';

export type LinkEdge = Edge<{ link: SchemeLink; route: Route }, 'link'>;

interface LineProps {
  link: SchemeLink;
  path: { line: string; tip: string };
}

const Line = memo(function Line({ link, path }: LineProps) {
  const look = useLook(useShallow((state) => state.links.get(link.id)));
  if (!look?.isShown) return null;
  const isKey = look.tone !== null;
  const name = classNames(
    ...['eg', look.tone, isKey && 'key', look.isOn && 'on', look.isDim && 'dim'],
  );
  return (
    <g className={name} style={{ '--w': widthOf(link) } as CSSProperties}>
      <path className="ed" d={path.line} />
      {path.tip !== '' && <path className="hd" d={path.tip} />}
    </g>
  );
});

const Link = ({ data }: EdgeProps<LinkEdge>) => data && <Line link={data.link} path={data.route} />;

/** The last parts of lines, inside of frames: they stand above the frames. */
export function Tails({ edges }: { edges: readonly LinkEdge[] }) {
  return (
    <ViewportPortal>
      <svg className="lbs tails" aria-hidden="true">
        {edges.map(
          ({ id, data }) =>
            data?.route.inside && <Line key={id} link={data.link} path={data.route.inside} />,
        )}
      </svg>
    </ViewportPortal>
  );
}

export const edgeTypes = { link: Link };

/** Follows the pointer; red when it would break a rule. Over a card it is as the finished one. */
export function DrawnLine(props: ConnectionLineComponentProps) {
  const { fromX, fromY, toX, toY, fromNode, toNode } = props;
  const direction = use(DirectionContext);
  const isBad = useLook(({ linking }) => linking?.targets?.get(toNode?.id ?? '') === false);
  const boxes = useLook((state) => state.boxes);
  const [from, to] = [boxes.get(fromNode.id), boxes.get(toNode?.id ?? '')];
  const line =
    from && to && from !== to
      ? routeLink(from, to, direction).line
      : routeToPoint({ x: fromX, y: fromY }, { x: toX, y: toY }, direction);
  return <path className={classNames('drawn', isBad && 'bad')} d={line} />;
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

/** A dashed line to where links come from, with a bar at its end: from here nobody uses the code. */
export function Cuts({ boxes }: { boxes: ReadonlyMap<string, Box> }) {
  const direction = use(DirectionContext);
  const items = useLook((state) => state.items);
  /** Another lane of the same layer stands right before it. */
  const isTight = (box: Box): boolean =>
    isInRows(direction) &&
    [...boxes.values()].some((other) => {
      const [upper, lower] = direction === 'down' ? [other, box] : [box, other];
      const gap = lower.y - upper.y - upper.height;
      return !other.hold && gap > 0 && gap < 40;
    });
  return (
    <ViewportPortal>
      <svg className="lbs stubs" aria-hidden="true">
        {[...items].map(([id, look]) => {
          const box = look.isCut ? boxes.get(id) : undefined;
          if (!box) return null;
          const { line, bar, label } = routeCut(box, direction, isTight(box));
          return (
            <g key={id}>
              <path className="d" d={line} />
              <path d={bar} />
              {label && (
                <text x={label.x} y={label.y}>
                  обрив
                </text>
              )}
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

const SIZE = ['var(--ink-soft)', 'рядки коду', 'size'] as const;

export function LinesKey() {
  const isDead = useExplore((state) => state.lens === 'dead');
  const hasWeight = useExplore((state) => state.scheme.weight);
  const lines = [...(isDead ? DEAD_LINES : LINES), ...(hasWeight ? [SIZE] : [])];
  return (
    <div className="lines" aria-hidden="true">
      {lines.map(([color, title, style]) => (
        <span key={title} style={{ '--e': color } as CSSProperties}>
          <i className={style} />
          {title}
        </span>
      ))}
    </div>
  );
}
