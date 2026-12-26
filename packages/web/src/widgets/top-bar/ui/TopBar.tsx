import { Fragment } from 'react';
import type { Project } from '@/entities/review';
import { explore, useExplore, type Mode as ModeId, type Place } from '@/features/explore';
import { BranchPicker } from '@/features/open-review';
import { ThemeButton } from '@/features/switch-theme';
import { Icon, type IconName } from '@/shared/ui';

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 24 24" aria-label="Diff View" role="img">
      <path d="M12 2v20" stroke="var(--ink)" strokeWidth="2" />
      <rect x="3" y="4" width="7" height="5" rx="1" fill="var(--added)" />
      <rect x="14" y="8" width="7" height="5" rx="1" fill="var(--changed)" />
      <rect x="3" y="14" width="7" height="5" rx="1" fill="var(--ghost)" />
    </svg>
  );
}

function Path({ project }: { project: Project | null }) {
  const place = useExplore((state) => state.place);
  const element = place.kind === 'module' ? project?.elements.get(place.id) : undefined;
  const module =
    place.kind === 'module' ? project?.modules.get(element?.module ?? place.id) : undefined;
  const layerId = place.kind === 'layer' ? place.id : module?.layer;
  const layer = project?.layers.find(({ id }) => id === layerId);
  const steps: [title: string, place: Place][] = [
    [project?.name ?? '', { kind: 'application' }],
    ...(layer && !layer.isCore
      ? [[layer.name, { kind: 'layer', id: layer.id }] satisfies [string, Place]]
      : []),
    ...(module
      ? [[module.name, { kind: 'module', id: module.id }] satisfies [string, Place]]
      : []),
    ...(element ? [[element.name, place] satisfies [string, Place]] : []),
  ];
  return (
    <nav id="path" aria-label="Рівень">
      {steps.map(([title, target], index) =>
        index === steps.length - 1 ? (
          <strong key={index} aria-current="page">
            {title}
          </strong>
        ) : (
          <Fragment key={index}>
            <button onClick={() => explore.goTo(target)}>{title}</button>
            <i>/</i>
          </Fragment>
        ),
      )}
    </nav>
  );
}

interface Mode {
  id: ModeId | null;
  title: string;
  icon: IconName;
  /** Why it cannot be opened. */
  missing?: string;
}

const MODES: Mode[] = [
  { id: 'design', title: 'Проєктування', icon: 'pencil' },
  { id: 'review', title: 'Ревʼю', icon: 'git-pull-request' },
  {
    ...{ id: null, title: 'Огляд', icon: 'telescope' },
    missing: 'Ще немає: потрібна історія версій',
  },
];

export function TopBar({ project }: { project: Project | null }) {
  const mode = useExplore((state) => state.mode);
  return (
    <>
      <header>
        <Logo />
        <Path project={project} />
        <span className="pr">
          {mode === 'review' ? (
            <>
              <BranchPicker side="base" /> ← <BranchPicker side="head" />
            </>
          ) : (
            'чернетка'
          )}
        </span>
        <ThemeButton />
      </header>
      <nav className="tabs" id="mode" aria-label="Режим">
        {MODES.map(({ id, title, icon, missing }) => (
          <button
            key={title}
            aria-current={id === mode ? 'page' : undefined}
            disabled={id === null}
            title={missing}
            onClick={() => id !== null && explore.setMode(id)}
          >
            <Icon name={icon} />
            {title}
          </button>
        ))}
      </nav>
    </>
  );
}
