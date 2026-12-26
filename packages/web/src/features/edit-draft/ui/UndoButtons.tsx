import { useEffect } from 'react';
import { Icon } from '@/shared/ui';
import { editDraft, useDraft } from '../model/store';

export function UndoButtons() {
  const { canUndo = false, canRedo = false } = useDraft((state) => state.draft) ?? {};

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const isTyping = (event.target as HTMLElement).matches('input, select, textarea');
      if (isTyping || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      // By the key and not by the letter, so it works in any layout.
      const isRedo = event.code === 'KeyY' || (event.code === 'KeyZ' && event.shiftKey);
      if (!isRedo && event.code !== 'KeyZ') return;
      event.preventDefault();
      void (isRedo ? editDraft.redo() : editDraft.undo());
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  return (
    <span className="grp">
      <button
        className="b sq"
        title="Скасувати крок (Ctrl+Z)"
        aria-label="Скасувати крок"
        disabled={!canUndo}
        onClick={() => void editDraft.undo()}
      >
        <Icon name="undo" />
      </button>
      <button
        className="b sq"
        title="Повторити крок (Ctrl+Shift+Z)"
        aria-label="Повторити крок"
        disabled={!canRedo}
        onClick={() => void editDraft.redo()}
      >
        <Icon name="redo" />
      </button>
    </span>
  );
}
