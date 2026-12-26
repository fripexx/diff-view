import { isFileOf, type Problem, type Project } from '@/entities/review';
import { explore, useExplore, type FileTab } from '@/features/explore';

/** Opens the code of a file. The tree marks the file, or the module when files are not shown. */
export function openFile(
  project: Project,
  id: string,
  options: { line?: number; tab?: FileTab } = {},
): void {
  const file = project.files.get(id);
  if (!file) return;
  const { place, fileTab } = useExplore.getState();
  const block = place.kind === 'module' && isFileOf(project, place.id, file) ? id : file.module;
  // Figures about the previous file are no reason to hide the code of the next one.
  const tab = options.tab ?? (fileTab === 'info' ? 'code' : fileTab);
  explore.openFile(id, block, { ...options, tab });
}

/** Leads to the import that breaks a rule, or to a module when no single import does. */
export function openProblem(project: Project, problem: Problem): void {
  const [from = ''] = problem.path;
  if (project.files.has(from)) {
    openFile(project, from, { tab: 'code' });
    return;
  }
  openModule(project, from);
}

/** Selects a module where the tree shows it, otherwise goes to the whole application first. */
export function openModule(project: Project, id: string): void {
  const module = project.modules.has(id) ? id : project.moduleOf(id);
  if (module === null) return;
  const { place } = useExplore.getState();
  if (place.kind === 'module') explore.goTo({ kind: 'application' }, module);
  else explore.select(module);
}
