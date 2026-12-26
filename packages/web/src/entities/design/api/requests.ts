import type {
  DraftAction,
  DraftData,
  PlanComparison,
  PlanData,
  PlanList,
  Targets,
} from '@archview/server';
import { listen, request, send } from '@/shared/api';

export const fetchDraft = (): Promise<DraftData> => request('draft');
export const changeDraft = (action: DraftAction): Promise<DraftData> => send('draft', action);
export const fetchTargets = (module: string): Promise<Targets> =>
  request('draft/targets', { module });
export const fetchPlans = (): Promise<PlanList> => request('plans');
export const fetchPlan = (number: number): Promise<PlanData> => request(`plans/${number}`);
export const savePlan = (): Promise<PlanData> => send('plans', {});
export const fetchComparison = (review: string, number: number): Promise<PlanComparison> =>
  request(`reviews/${review}/plan`, { number: String(number) });

/**
 * `onChange` gets the revision after every change, whoever has made it. `onConnect` is called when
 * the connection is there again: changes made meanwhile were not told.
 */
export function listenToDraft(
  onChange: (revision: number) => void,
  onConnect: () => void,
): () => void {
  const stops = [listen('draft', (data) => onChange(Number(data))), listen('open', onConnect)];
  return () => stops.forEach((stop) => stop());
}
