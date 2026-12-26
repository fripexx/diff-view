import { StatusMark, type Problem, type Project } from '@/entities/review';
import { Row } from '@/shared/ui';
import { openProblem } from '../model/navigate';

const shortName = (project: Project, id: string): string =>
  project.modules.get(id)?.short ?? project.files.get(id)?.short ?? id.replace(/^\w+:/, '');

/** Violations as links to the imports that cause them. */
export function ProblemList({ project, problems }: { project: Project; problems: Problem[] }) {
  return (
    <div className="box">
      {problems.map((problem) => {
        const { id, why, isNew, exception, isCycle, modules, path, severity } = problem;
        const names = modules.map((module) => shortName(project, module));
        // A cycle inside one module is told by its files.
        const steps = isCycle
          ? [...(names.length > 1 ? names : path.map((file) => shortName(project, file)))]
          : names;
        if (isCycle && steps[0] !== undefined) steps.push(steps[0]);
        const file = project.files.get(path[0] ?? '');
        return (
          <Row
            key={id}
            icon={<StatusMark status="bad" />}
            extra={exception !== null ? 'виняток' : isNew ? 'нове' : 'старе'}
            note={
              <>
                {why}
                {severity === 'warn' && ' Це попередження, а не помилка.'}
                {exception !== null && ` Прийнято: ${exception}.`}
                {!isCycle && file && (
                  <>
                    <br />
                    <code>{file.short}</code>
                  </>
                )}
              </>
            }
            onClick={() => openProblem(project, problem)}
          >
            {steps.join(' → ')}
          </Row>
        );
      })}
    </div>
  );
}

export function ProblemsTab({ project }: { project: Project }) {
  const active = project.problems.filter((problem) => problem.exception === null);
  const groups: [title: string, problems: Problem[]][] = [
    ['Нові', active.filter((problem) => problem.isNew)],
    ['Були й раніше', active.filter((problem) => !problem.isNew)],
    ['Прийняті винятки', project.problems.filter((problem) => problem.exception !== null)],
  ];
  const resolved = project.data.review.violations.resolved.length;
  return (
    <>
      <h1>{active.length === 0 ? 'Порушень немає' : 'Порушення'}</h1>
      <p className="soft">
        Правила задає набір FSD і файл <code>architecture.yaml</code>, якщо він є в проєкті.
        {resolved > 0 && ` Гілка виправила старих порушень: ${resolved}.`}
      </p>
      {groups.map(
        ([title, problems]) =>
          problems.length > 0 && (
            <section key={title}>
              <h2>
                {title}: {problems.length}
              </h2>
              <ProblemList project={project} problems={problems} />
            </section>
          ),
      )}
    </>
  );
}
