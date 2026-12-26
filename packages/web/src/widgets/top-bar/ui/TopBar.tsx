import { Fragment } from 'react';
import { explore, useExplore, type Place } from '@/features/explore';
import { BranchPicker, useReview } from '@/features/open-review';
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

function Path() {
  const place = useExplore((state) => state.place);
  const project = useReview((state) => state.project);
  const module = place.kind === 'module' ? project?.modules.get(place.id) : undefined;
  const layerId = place.kind === 'layer' ? place.id : module?.layer;
  const layer = project?.layers.find(({ id }) => id === layerId);
  const steps: [title: string, place: Place][] = [
    [project?.name ?? '', { kind: 'application' }],
    ...(layer && !layer.isCore
      ? [[layer.name, { kind: 'layer', id: layer.id }] satisfies [string, Place]]
      : []),
    ...(module ? [[module.name, place] satisfies [string, Place]] : []),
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
  title: string;
  icon: IconName;
  /** Why it cannot be opened. */
  missing?: string;
}

const MODES: Mode[] = [
  { title: 'Проєктування', icon: 'pencil', missing: 'Буде на наступному етапі' },
  { title: 'Ревʼю', icon: 'git-pull-request' },
  { title: 'Огляд', icon: 'telescope', missing: 'Ще немає: потрібна історія версій' },
];

export function TopBar() {
  return (
    <>
      <header>
        <Logo />
        <Path />
        <span className="pr">
          <BranchPicker side="base" /> ← <BranchPicker side="head" />
        </span>
        <ThemeButton />
      </header>
      <nav className="tabs" id="mode" aria-label="Режим">
        {MODES.map(({ title, icon, missing }) => (
          <button
            key={title}
            aria-current={missing === undefined ? 'page' : undefined}
            disabled={missing !== undefined}
            title={missing}
          >
            <Icon name={icon} />
            {title}
          </button>
        ))}
      </nav>
    </>
  );
}
