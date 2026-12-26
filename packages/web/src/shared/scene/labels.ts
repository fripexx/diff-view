import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Vector3, type PerspectiveCamera } from 'three';
import type { FloorPlace } from './layout';
import type { SceneState } from './types';
import type { BlockView } from './views';

export interface FloorLabel {
  element: HTMLSpanElement;
  place: FloorPlace;
}

interface LabelInput {
  floors: FloorLabel[];
  blocks: BlockView[];
  state: SceneState;
  hovered: BlockView | null;
  /** Names of all blocks, not only of the important ones. */
  showAll: boolean;
}

/** Puts names over the scene. A name that would cover a more important one is hidden. */
export function createLabelPlacer(
  camera: PerspectiveCamera,
  controls: OrbitControls,
  size: { width: number; height: number },
) {
  const point = new Vector3();
  const right = new Vector3();
  const toScreen = (): [x: number, y: number] => {
    point.project(camera);
    return [((point.x + 1) / 2) * size.width, ((1 - point.y) / 2) * size.height];
  };

  return ({ floors, blocks, state, hovered, showAll }: LabelInput): void => {
    const used: [number, number, number, number][] = [];
    const put = (
      element: HTMLElement,
      x: number,
      y: number,
      width: number,
      height: number,
      force = false,
    ): boolean => {
      const isHit = used.some(
        ([left, top, end, bottom]) =>
          x < end + 3 && x + width > left - 3 && y < bottom + 2 && y + height > top - 2,
      );
      const isInside =
        x > -4 && x + width < size.width + 4 && y > 8 && y + height < size.height - 14;
      const isShown = (force || !isHit) && isInside;
      element.style.visibility = isShown ? 'visible' : 'hidden';
      if (isShown) {
        used.push([x, y, x + width, y + height]);
        element.style.transform = `translate(${Math.trunc(x)}px,${Math.trunc(y)}px)`;
      }
      return isShown;
    };

    right.setFromMatrixColumn(camera.matrix, 0);
    const forward = camera.position.clone().sub(controls.target).setY(0).normalize();
    const isFromTop = controls.getPolarAngle() < 0.35;
    for (const { element, place } of floors) {
      const isHidden = isFromTop || place.floor.core;
      element.style.display = isHidden ? 'none' : '';
      if (isHidden) continue;
      point.copy(right).multiplyScalar(-(place.radius + 1.9)).setY(place.y);
      const [x, y] = toScreen();
      const width = element.offsetWidth;
      put(element, Math.max(8, x - width), y - 18, width, 36);
    }

    const isDead = state.lens === 'dead';
    const isBad = (view: BlockView): boolean => !isDead && view.out.some(({ link }) => link.bad);
    const rank = (view: BlockView): number => {
      if (view.block.id === state.selected) return 0;
      if (view === hovered) return 1;
      if (isDead && view.block.dead !== null) return 1.5;
      if (isBad(view) || view.block.movedFrom !== null) return 2;
      if (view.block.status !== null || (state.selected !== null && view.lit)) return 3;
      return 4;
    };
    const isNear = camera.position.distanceTo(controls.target) < size.height / 17;
    const ranked = blocks
      .map((view) => ({ view, order: rank(view) }))
      .sort((a, b) => a.order - b.order);
    for (const { view, order } of ranked) {
      const { label, block } = view;
      const isWanted =
        view.group.visible &&
        view.lit &&
        (order < 4 || showAll || isNear || state.flat || state.found !== null || state.floor !== null);
      if (!isWanted) {
        label.style.visibility = 'hidden';
        continue;
      }
      const isSelected = block.id === state.selected;
      const names = [
        'lab',
        isSelected && 'sel',
        !isSelected && state.time > 0.8 && isBad(view) && 'bad',
        !isSelected && isDead && block.dead?.level === 3 && 'l3',
        block.movedFrom !== null && 'moved',
        block.ghost ? 'was' : block.status === 'removed' && view.progress > 0.5 && 'gone',
      ];
      const name = names.filter(Boolean).join(' ');
      if (label.className !== name) label.className = name;
      point.copy(view.now);
      point.y += view.top + view.lift + 0.25;
      const [x, y] = toScreen();
      const { offsetWidth: width, offsetHeight: height } = label;
      const isPut = put(label, x - width / 2, y - height - 2, width, height, order < 2);
      if (!isPut && block.movedFrom !== null) {
        // The new place of a moved block matters enough to try below the block as well.
        point.copy(view.now).addScaledVector(forward, 1.1);
        const [x2, y2] = toScreen();
        put(label, x2 - width / 2, y2 + 4, width, height);
      }
    }
  };
}
