import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  applicationLevel,
  commitTimeline,
  moduleLevel,
  type Level,
  type Project,
} from '@/entities/review';
import { explore, useExplore, type ExploreState } from '@/features/explore';
import { useReview } from '@/features/open-review';
import { createScene, linearTimeline, type SceneHandle, type SceneState } from '@/shared/scene';

const PLAY_TIME = 7000;

function toSceneState(state: ExploreState, level: Level | null): SceneState {
  const query = state.query.trim().toLowerCase();
  const isFound = (id: string, label: string): boolean =>
    `${id.replace(/^\w+:/, '')} ${label}`.toLowerCase().includes(query);
  return {
    time: state.time,
    flat: state.isFlat,
    selected: query === '' ? state.selected : null,
    found:
      query === '' || !level
        ? null
        : new Set(
            level.scene.blocks.filter(({ id, label }) => isFound(id, label)).map(({ id }) => id),
          ),
    floor: state.place.kind === 'layer' ? state.place.id : null,
    lens: state.lens,
    allLinks: state.allLinks,
    onlyChanged: state.onlyChanged,
    spread: state.spread,
    rise: state.rise,
    linking: false,
  };
}

const levelOf = (project: Project | null, module: string | null): Level | null => {
  if (!project) return null;
  return module !== null && project.modules.has(module)
    ? moduleLevel(project, module)
    : applicationLevel(project);
};

/** Ties the scene, which is not a React thing, to the state of the screen. */
export function useScene(
  stage: RefObject<HTMLDivElement | null>,
  labels: RefObject<HTMLDivElement | null>,
) {
  const project = useReview((state) => state.project);
  const steps = useReview((state) => state.steps);
  const place = useExplore((state) => state.place);
  const module = place.kind === 'module' ? place.id : null;
  const layer = place.kind === 'layer' ? place.id : null;
  const level = useMemo(() => levelOf(project, module), [project, module]);

  const scene = useRef<SceneHandle | null>(null);
  const current = useRef<Level | null>(null);
  const previous = useRef<{ module: string | null; layer: string | null }>({ module, layer });
  const [hasFailed, setFailed] = useState(false);

  useEffect(() => {
    if (!stage.current || !labels.current) return undefined;
    const pick = (id: string | null): void =>
      explore.select(id === null ? null : (current.current?.ghosts.get(id) ?? id));
    let handle: SceneHandle;
    try {
      handle = createScene({
        stage: stage.current,
        labels: labels.current,
        state: toSceneState(useExplore.getState(), null),
        events: {
          onPick: pick,
          onEnter: explore.enter,
          onFloor: (id) => explore.goTo({ kind: 'layer', id }),
          onAdd: () => {},
          onOffer: (offer) => useExplore.setState({ offer }),
          onTurn: () => useExplore.setState({ angle: null }),
        },
      });
    } catch (error) {
      console.error(error);
      setFailed(true);
      return undefined;
    }
    scene.current = handle;
    const stop = useExplore.subscribe((state, before) => {
      handle.setState(toSceneState(state, current.current));
      const hasTurned = state.angle !== before.angle && state.angle !== null;
      if (hasTurned || state.isFlat !== before.isFlat) handle.go(state.angle);
      if (state.entering !== null && state.entering !== before.entering) {
        const id = state.entering;
        handle.dive(id, () => explore.goTo({ kind: 'module', id }));
      }
    });
    return () => {
      stop();
      handle.dispose();
      scene.current = null;
    };
  }, [stage, labels]);

  useEffect(() => {
    if (!scene.current || !level) return;
    current.current = level;
    scene.current.setState(toSceneState(useExplore.getState(), level));
    scene.current.setModel(level.scene, { from: previous.current.module });
    previous.current.module = module;
    // Another module means another level, so `module` changes together with it.
  }, [level, module]);

  useEffect(() => {
    if (!project || !level) return;
    const hasSteps = steps !== null && steps.length > 0;
    scene.current?.setTimeline(hasSteps ? commitTimeline(project, level, steps) : linearTimeline);
  }, [project, level, steps]);

  useEffect(() => {
    if (previous.current.layer === layer) return;
    previous.current.layer = layer;
    scene.current?.go(useExplore.getState().angle ?? 'normal');
  }, [layer]);

  const isPlaying = useExplore((state) => state.isPlaying);
  useEffect(() => {
    if (!isPlaying) return undefined;
    const start = performance.now();
    let request = 0;
    const tick = (now: number): void => {
      const time = Math.min(1, Math.max(0, (now - start) / PLAY_TIME));
      useExplore.setState({ time, isPlaying: time < 1 });
      if (time < 1) request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [isPlaying]);

  return { scene, level, hasFailed };
}
