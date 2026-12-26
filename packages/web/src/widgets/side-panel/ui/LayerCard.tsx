import {
  STATUS_WORDS,
  StatusMark,
  type Project,
  type ProjectLayer,
} from '@/entities/review';
import { editDraft } from '@/features/edit-draft';
import { explore, useExplore } from '@/features/explore';
import { pluralWord } from '@/shared/lib';
import { Row } from '@/shared/ui';
import { ProblemList } from './Problems';

const ABOUT: Record<string, string> = {
  app: 'Запуск застосунку. Може імпортувати всі шари.',
  pages: 'Сторінки застосунку. Можуть імпортувати widgets, features, entities і shared.',
  widgets: 'Великі блоки сторінок. Можуть імпортувати features, entities і shared.',
  features: 'Дії користувача. Можуть імпортувати лише entities і shared.',
  entities: 'Сутності предметної області. Можуть імпортувати лише shared.',
  shared: 'Спільний код. Не імпортує жоден шар вище.',
};

export function LayerCard({ project, layer }: { project: Project; layer: ProjectLayer }) {
  const isDesign = useExplore((state) => state.mode === 'design');
  const ids = new Set(layer.modules.map((module) => module.id));
  const problems = project.problems.filter(
    (problem) => problem.exception === null && problem.modules.some((id) => ids.has(id)),
  );
  const present = layer.modules.filter((module) => module.status !== 'removed').length;
  const touched = layer.modules.filter((module) => module.status !== null).length;
  return (
    <>
      <h1 className="mono">{layer.name}</h1>
      <p className="soft">{ABOUT[layer.name] ?? 'Може залежати лише від шарів нижче.'}</p>
      {isDesign && !layer.isCore && (
        <button
          className="go"
          onClick={() => {
            explore.goTo({ kind: 'application' });
            useExplore.setState({ tab: 'summary' });
            editDraft.startAdding(layer.name);
          }}
        >
          Додати блок у цей шар
        </button>
      )}
      <div className="nums">
        <div>
          <b>{present}</b>
          {pluralWord(present, 'модуль', 'модулі', 'модулів')}
        </div>
        <div>
          <b>{touched}</b>зачеплено
        </div>
        <div className={problems.length > 0 ? 't-bad' : ''}>
          <b>{problems.length}</b>
          {pluralWord(problems.length, 'порушення', 'порушення', 'порушень')}
        </div>
      </div>
      {problems.length > 0 && (
        <>
          <h2>Порушення правил</h2>
          <ProblemList project={project} problems={problems} />
        </>
      )}
      <h2>Модулі шару</h2>
      <div className="box">
        {layer.modules.map(({ id, short, status }) => (
          <Row
            key={id}
            icon={<StatusMark status={status} otherwise="module" />}
            extra={status === null ? '' : STATUS_WORDS[status]}
            onClick={() => explore.select(id)}
          >
            {short}
          </Row>
        ))}
      </div>
    </>
  );
}
