import type { Targets } from '@archview/server';
import { editDraft, useDraft } from '../model/store';
import { useTargets } from './TargetSelect';

/** What will happen if the link ends at the block under the pointer. */
function tellAim(aim: string, targets: Targets): string {
  const target = targets.find(({ module }) => module === aim);
  if (!target) return `${aim}: такий звʼязок уже є або неможливий`;
  if (target.breaks.length === 0) return `${aim}: дозволено`;
  return `${aim}: порушить правило. ${target.breaks.map(({ title }) => title).join('. ')}`;
}

/** Over the view while a link waits for its other end. */
export function LinkHint() {
  const linking = useDraft((state) => state.linking);
  const name = useDraft((state) => state.project?.modules.get(linking ?? '')?.short);
  return linking === null || name === undefined ? null : <Hint name={name} />;
}

function Hint({ name }: { name: string }) {
  const aim = useDraft((state) => state.aim);
  const targets = useTargets(name);
  return (
    <div id="hint" role="status">
      <span>
        {aim === null || aim === name || targets.length === 0
          ? `Натисніть блок, від якого залежатиме ${name.split('/').at(-1)}`
          : tellAim(aim, targets)}
      </span>
      <button className="btn" onClick={editDraft.stopLinking}>
        Скасувати
      </button>
    </div>
  );
}
