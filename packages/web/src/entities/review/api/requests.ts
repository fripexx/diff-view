import type { BranchList, FileData, ProjectInfo, ReviewData, Steps } from '@archview/server';
import { request } from '@/shared/api';

export const fetchProject = (): Promise<ProjectInfo> => request('project');
export const fetchBranches = (base: string): Promise<BranchList> => request('branches', { base });
export const fetchReview = (base: string, head: string): Promise<ReviewData> =>
  request('review', { base, head });
export const fetchSteps = (id: string): Promise<Steps> => request(`reviews/${id}/steps`);
export const fetchFile = (id: string, path: string): Promise<FileData> =>
  request(`reviews/${id}/file`, { path });
