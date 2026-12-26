import { editDraft } from '@/features/edit-draft';
import { explore, useExplore } from '@/features/explore';

/** Opens the form of a new block in the panel. */
export function startAdding(layerId: string): void {
  explore.goTo({ kind: 'application' });
  useExplore.setState({ tab: 'summary', isPanelOpen: true });
  editDraft.startAdding(layerId.split(/[:/]/).at(-1) ?? layerId);
}
