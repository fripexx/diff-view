import { useEffect, useRef } from 'react';
import type { Project } from '@/entities/review';
import { explore, useExplore } from '@/features/explore';
import { Icon } from '@/shared/ui';

interface GoToButtonProps {
  project: Project | null;
  /** The button stands over the view, so turning the wheel on it goes on with zooming. */
  onWheel: (event: WheelEvent) => void;
  onGo?: () => void;
}

/** Appears when somebody zooms far in or out, and offers the next level. */
export function GoToButton({ project, onWheel, onGo }: GoToButtonProps) {
  const offer = useExplore((state) => state.offer);
  const place = useExplore((state) => state.place);
  const button = useRef<HTMLButtonElement>(null);

  // React listens to wheels passively, and this one has to stop the page from scrolling.
  useEffect(() => {
    const element = button.current;
    element?.addEventListener('wheel', onWheel, { passive: false });
    return () => element?.removeEventListener('wheel', onWheel);
  });

  if (!offer || (offer.kind === 'up' && place.kind === 'application')) return null;
  const name =
    offer.kind === 'up'
      ? ''
      : (project?.modules.get(offer.id)?.name ??
        project?.elements.get(offer.id)?.name ?? project?.files.get(offer.id)?.name ?? '');
  const title = {
    up: 'Перейти до всього застосунку',
    enter: `Перейти в ${offer.kind !== 'up' && project?.elements.has(offer.id) ? 'елемент' : 'модуль'} ${name}`,
    open: `Відкрити файл ${name}`,
  }[offer.kind];
  const go = (): void => {
    onGo?.();
    if (offer.kind === 'up') explore.up();
    else if (offer.kind === 'enter') explore.enter(offer.id);
    else explore.select(offer.id);
  };
  return (
    <button className="b" id="goto" ref={button} onClick={go}>
      <Icon name={offer.kind === 'up' ? 'arrow-left' : 'chevron-right'} />
      <span>{title}</span>
    </button>
  );
}
