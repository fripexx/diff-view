import type { ReactNode } from 'react';
import { StatusMark, type Project } from '@/entities/review';
import { useExplore } from '@/features/explore';
import { BranchPicker, useReview } from '@/features/open-review';
import { inFiles, inLines, number, plural, pluralWord, signed } from '@/shared/lib';
import type { Status } from '@/shared/scene';
import { Icon } from '@/shared/ui';
import { PlanCheck } from './PlanCheck';

const WORDS: [status: Status, one: string, few: string, many: string][] = [
  ['added', 'новий', 'нові', 'нових'],
  ['changed', 'змінений', 'змінені', 'змінених'],
  ['moved', 'переміщений', 'переміщені', 'переміщених'],
  ['removed', 'видалений', 'видалені', 'видалених'],
];

interface CheckProps {
  isFine: boolean;
  title: string;
  children: ReactNode;
}

function Check({ isFine, title, children }: CheckProps) {
  return (
    <button className="row" onClick={() => useExplore.setState({ tab: 'problems' })}>
      {isFine ? (
        <Icon name="check-circle-fill" className="i-added" />
      ) : (
        <StatusMark status="bad" />
      )}
      <span>{title}</span>
      <Icon name="chevron-right" className="i-" />
      <small>{children}</small>
    </button>
  );
}

/** What the figures leave out. */
export function Unseen({ project }: { project: Project }) {
  const { diff, exclusions, otherFiles } = project.data.review;
  const { excluded, unresolved, tests } = diff.head;
  const hidden = excluded.reduce((total, item) => total + (item.sourceFiles ?? 0), 0);
  const patterns = [...new Set(excluded.map((item) => item.pattern))];
  const other = (kind: (typeof otherFiles)[number]['kind']): number =>
    otherFiles.filter((file) => file.kind === kind).length;
  const changedRules = exclusions.onlyInBase.length + exclusions.onlyInHead.length;
  return (
    <details className="more">
      <summary>Чого тут не видно</summary>
      <p>
        <b>Виключено:</b>{' '}
        {patterns.map((pattern, index) => (
          <span key={pattern}>
            {index > 0 && ', '}
            <code>{pattern}</code>
          </span>
        ))}
        {hidden > 0 && `. З них ${inFiles(hidden)} коду застосунку`}.
        {changedRules > 0 && ' Гілка змінила правила виключення, обидві версії пораховано за новими.'}
      </p>
      <p>
        <b>Тести лише пораховано:</b> {inFiles(tests.files)}, {inLines(tests.loc)}.
      </p>
      {otherFiles.length > 0 && (
        <p>
          <b>Гілка змінила ще {inFiles(otherFiles.length)} поза деревом:</b> тести {other('test')},
          виключені {other('excluded')}, не код {other('not-source')}.
        </p>
      )}
      {project.outside.length > 0 && (
        <p>
          <b>{inFiles(project.outside.length)} поза шарами</b> є лише у вкладці «Директорії».
        </p>
      )}
      <p>
        <b>Граф може бути неповним.</b> Події, залежності за назвою і динамічні імпорти зі змінним
        шляхом з коду не видно.
        {unresolved.length > 0 &&
          ` Не вдалося знайти ${plural(unresolved.length, 'імпорт', 'імпорти', 'імпортів')}: `}
        {unresolved.slice(0, 5).map((item, index) => (
          <span key={`${item.from}:${item.line}`}>
            {index > 0 && ', '}
            <code>
              {item.from}:{item.line}
            </code>
          </span>
        ))}
      </p>
    </details>
  );
}

export function Summary({ project }: { project: Project }) {
  const steps = useReview((state) => state.steps);
  const { review, merged, commits, base } = project.data;
  const { before, after } = review.diff.size;
  const modules = [...project.modules.values()];
  const touched = modules.filter((module) => module.status !== null).length;
  const active = project.problems.filter((problem) => problem.exception === null);
  const count = (isNew: boolean, isCycle: boolean): number =>
    active.filter((item) => item.isNew === isNew && item.isCycle === isCycle).length;
  const fresh = count(true, true) + count(true, false);
  const added = after.loc - before.loc;

  const conclusion =
    commits.length === 0
      ? 'Гілки не відрізняються'
      : fresh > 0
        ? `Гілка додає ${plural(fresh, 'нове порушення', 'нові порушення', 'нових порушень')}`
        : touched === 0
          ? 'Архітектура не змінилася'
          : `Нових порушень немає, зачеплено ${plural(touched, 'модуль', 'модулі', 'модулів')}`;

  return (
    <>
      <h1>{conclusion}</h1>
      <div className="meta">
        <span className={merged ? 'state merged' : 'state'}>
          <Icon name="git-branch" />
          {merged ? 'Влито' : 'Не влито'}
        </span>
        <BranchPicker side="base" />
        <Icon name="arrow-left" className="i-" />
        <BranchPicker side="head" />
      </div>
      {merged && (
        <p className="soft">
          Гілка вже є в <code>{base}</code>, тому її порівняно з тим, що було до злиття.
        </p>
      )}
      <div className="stat">
        {WORDS.map(([status, ...words]) => {
          const total = modules.filter((module) => module.status === status).length;
          return (
            total > 0 && (
              <span key={status}>
                <StatusMark status={status} />
                <b>{total}</b> {pluralWord(total, ...words)}
              </span>
            )
          );
        })}
        {touched > 0 && <span className="soft">модулів</span>}
      </div>
      <dl className="sizes">
        <dt>Рядків коду</dt>
        <dd>
          {number(before.loc)} → {number(after.loc)}{' '}
          <b className={added > 0 ? 't-added' : added < 0 ? 't-removed' : ''}>{signed(added)}</b>
        </dd>
        <dt>Файлів</dt>
        <dd>
          {number(before.files)} → {number(after.files)}
        </dd>
        <dt>Файлів тестів</dt>
        <dd>
          {number(before.testFiles)} → {number(after.testFiles)}
        </dd>
      </dl>

      <h2>Перевірки</h2>
      <div className="box">
        <div className="hd">
          {fresh > 0 ? (
            <StatusMark status="bad" />
          ) : (
            <Icon name="check-circle-fill" className="i-added" />
          )}
          <b>{fresh > 0 ? 'Є що виправити до злиття' : 'Гілка не погіршує архітектуру'}</b>
          <small>Порівняно з тим, що вже було в {base}</small>
        </div>
        <Check isFine={count(true, false) === 0} title="Правила архітектури">
          Нових порушень: {count(true, false)}, старих: {count(false, false)}
        </Check>
        <Check isFine={count(true, true) === 0} title="Циклічні залежності">
          Нових циклів: {count(true, true)}, старих: {count(false, true)}
        </Check>
      </div>

      {commits.length > 0 && (
        <>
          <h2>Коміти: {commits.length}</h2>
          <div className="box">
            {[...commits].reverse().map(({ sha, subject }) => {
              const at = steps?.findIndex((step) => step.commit === sha) ?? -1;
              return (
                <button
                  key={sha}
                  className="row"
                  disabled={at === -1}
                  title="Показати дерево на цьому коміті"
                  onClick={() =>
                    useExplore.setState({
                      isPlaying: false,
                      time: (at + 1) / (steps?.length ?? 1),
                    })
                  }
                >
                  <Icon name="history" className="i-" />
                  <span>{subject}</span>
                  <em>
                    <code>{sha.slice(0, 7)}</code>
                  </em>
                </button>
              );
            })}
          </div>
        </>
      )}
      <PlanCheck project={project} />
      <Unseen project={project} />
    </>
  );
}
