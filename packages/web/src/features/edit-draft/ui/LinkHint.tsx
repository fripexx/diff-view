import { editDraft, useDraft } from '../model/store';

/** Over the tree while a link waits for its other end. */
export function LinkHint() {
  const { linking, project } = useDraft();
  if (linking === null) return null;
  return (
    <div id="hint" role="status">
      <span>Натисніть блок, від якого залежатиме {project?.modules.get(linking)?.name}</span>
      <button className="btn" onClick={editDraft.stopLinking}>
        Скасувати
      </button>
    </div>
  );
}
