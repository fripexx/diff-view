import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  applicationLevel,
  commitTimeline,
  moduleLevel,
  type Level,
  type Project,
} from '@/entities/review';
import { explore, useExplore, type ExploreState } from '@/features/explore';
import { editDraft, useDraft } from '@/features/edit-draft';
import { useReview } from '@/features/open-review';
import { startAdding } from './startAdding';
import { createScene, linearTimeline, type SceneHandle, type SceneState } from '@/shared/scene';

function toSceneState(
  state: ExploreState,
  level: Level | null,
  project: Project | null,
): SceneState {
  // The tree has no blocks for elements of the shared layer: their folder stands for them.
  const toBlock = (id: string | null): string | null =>
    project?.elements.get(id ?? '')?.module ?? id;
  const query = state.query.trim().toLowerCase();
  const isFound = (id: string, label: string): boolean =>
    `${id.replace(/^\w+:/, '')} ${label}`.toLowerCase().includes(query);
  return {
    time: state.mode === 'design' ? 1 : state.time,
    flat: state.view === 'floors',
    selected: query === '' ? toBlock(state.selected) : null,
    found:
      query === '' || !level
        ? null
        : new Set(
            level.scene.blocks.filter(({ id, label }) => isFound(id, label)).map(({ id }) => id),
          ),
    floor: state.place.kind === 'layer' ? state.place.id : null,
    lens: state.lens,
    band: state.band,
    allLinks: state.allLinks,
    onlyChanged: state.onlyChanged,
    spread: state.spread,
    rise: state.rise,
    linking: useDraft.getState().linking !== null,
  };
}

const levelOf = (
  project: Project | null,
  module: string | null,
  options: { canAdd: boolean; showDead: boolean },
): Level | null => {
  if (!project) return null;
  return module !== null && project.modules.has(module)
    ? moduleLevel(project, module)
    : applicationLevel(project, options);
};

/** Ties the scene, which is not a React thing, to the state of the screen. */
export function useScene(
  stage: RefObject<HTMLDivElement | null>,
  labels: RefObject<HTMLDivElement | null>,
  project: Project | null,
) {
  const isDesign = useExplore((state) => state.mode === 'design');
  const reviewSteps = useReview((state) => state.steps);
  const steps = isDesign ? null : reviewSteps;
  const place = useExplore((state) => state.place);
  // The tree has no level for an element: it shows the folder that holds it.
  const module =
    place.kind === 'module' ? (project?.elements.get(place.id)?.module ?? place.id) : null;
  const layer = place.kind === 'layer' ? place.id : null;
  const showDead = useExplore((state) => state.lens === 'dead');
  const level = useMemo(
    () => levelOf(project, module, { canAdd: isDesign, showDead }),
    [project, module, isDesign, showDead],
  );

  const scene = useRef<SceneHandle | null>(null);
  const current = useRef<Level | null>(null);
  const shownProject = useRef<Project | null>(null);
  const previous = useRef<{
    module: string | null;
    layer: string | null;
    draft: string | null;
    showDead: boolean;
  }>({ module, layer, draft: null, showDead });
  /** What the draft stands on; null outside of design. */
  const draft = isDesign && project ? `${project.data.base} ${project.data.layers.join()}` : null;
  const [hasFailed, setFailed] = useState(false);

  useEffect(() => {
    if (!stage.current || !labels.current) return undefined;
    const pick = (id: string | null): void => {
      if (useDraft.getState().linking === null) {
        explore.select(id === null ? null : (current.current?.ghosts.get(id) ?? id));
      } else if (id !== null) void editDraft.finishLinking(id);
    };
    let handle: SceneHandle;
    try {
      handle = createScene({
        stage: stage.current,
        labels: labels.current,
        state: toSceneState(useExplore.getState(), null, null),
        events: {
          onPick: pick,
          onEnter: explore.enter,
          onFloor: (id) => explore.goTo({ kind: 'layer', id }),
          onAdd: (id) => {
            startAdding(id);
          },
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
      handle.setState(toSceneState(state, current.current, shownProject.current));
      const hasTurned = state.angle !== before.angle && state.angle !== null;
      if (hasTurned || state.view !== before.view) handle.go(state.angle);
      if (state.entering !== null && state.entering !== before.entering) {
        const id = state.entering;
        handle.dive(id, () => explore.goTo({ kind: 'module', id }));
      }
    });
    const stopLinking = useDraft.subscribe((state, before) => {
      if (state.linking === before.linking) return;
      handle.setState(toSceneState(useExplore.getState(), current.current, shownProject.current));
    });
    return () => {
      stop();
      stopLinking();
      handle.dispose();
      scene.current = null;
    };
  }, [stage, labels]);

  useEffect(() => {
    if (!scene.current || !level) return;
    current.current = level;
    shownProject.current = project;
    scene.current.setState(toSceneState(useExplore.getState(), level, project));
    // A step of a draft or a highlight changes the tree on the spot; other levels are flown to.
    const isStep = draft !== null && previous.current.draft === draft;
    const isSamePlace =
      previous.current.module === module && (isStep || previous.current.showDead !== showDead);
    scene.current.setModel(level.scene, {
      from: previous.current.module,
      keepCamera: isSamePlace,
    });
    previous.current = { ...previous.current, module, draft, showDead };
    // Another module means another level, so `module` changes together with it.
  }, [level, module, draft, project, showDead]);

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

  return { scene, level, hasFailed };
}
