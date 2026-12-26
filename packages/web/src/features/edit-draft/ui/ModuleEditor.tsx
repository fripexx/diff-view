import { useState } from 'react';
import { aboutOf } from '@/entities/design';
import { StatusMark, type Project, type ProjectModule } from '@/entities/review';
import { editDraft, useDraft } from '../model/store';
import { TargetSelect, useTargets } from './TargetSelect';

function Description({ module, text }: { module: string; text: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return (
      <>
        {text !== '' && <p>{text}</p>}
        <button className="btn flush" onClick={() => setDraft(text)}>
          {text === '' ? 'Додати опис' : 'Змінити опис'}
        </button>
      </>
    );
  }
  const save = async (): Promise<void> => {
    if (await editDraft.apply({ type: 'describe', module, about: draft.trim() })) setDraft(null);
  };
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor="about">Що робить модуль</label>
      <textarea
        id="about"
        rows={3}
        autoFocus
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className="two">
        <button className="go pri">Зберегти опис</button>
        <button type="button" className="btn" onClick={() => setDraft(null)}>
          Закрити
        </button>
      </div>
    </form>
  );
}

/** Everything that can be done with one module of the draft. */
export function ModuleEditor({ project, module }: { project: Project; module: ProjectModule }) {
  const { draft, error, linking } = useDraft();
  const targets = useTargets(module.short);
  if (module.status === 'removed') {
    return (
      <button
        className="go"
        onClick={() => void editDraft.apply({ type: 'add-module', module: module.short })}
      >
        Повернути модуль
      </button>
    );
  }
  const links = project.moduleLinks.filter(
    (link) => link.from === module.id && link.status !== 'removed',
  );
  return (
    <>
      <Description
        key={module.id}
        module={module.short}
        text={aboutOf(draft?.operations ?? [], module.short)}
      />
      <button
        className="go"
        disabled={linking !== null}
        onClick={() => editDraft.startLinking(module.id)}
      >
        Провести звʼязок у дереві
      </button>
      <button
        className="go danger"
        onClick={() => void editDraft.apply({ type: 'remove-module', module: module.short })}
      >
        {module.status === 'added' ? 'Прибрати з чернетки' : 'Прибрати модуль'}
      </button>
      {error !== null && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <h2>Залежить від</h2>
      <div className="form bare">
        <TargetSelect
          id="target"
          targets={targets}
          onPick={(to) => void editDraft.apply({ type: 'add-link', from: module.short, to })}
        />
      </div>
      {links.map((link) => {
        const to = project.modules.get(link.to)?.short ?? '';
        return (
          <div className="op" key={link.id} title={link.problems.map((item) => item.why).join(' ')}>
            <StatusMark
              status={link.problems.length > 0 ? 'bad' : link.status}
              otherwise="module"
            />
            <code>{to}</code>
            <button
              className="btn"
              aria-label={`Прибрати залежність від ${to}`}
              onClick={() =>
                void editDraft.apply({ type: 'remove-link', from: module.short, to })
              }
            >
              Прибрати
            </button>
          </div>
        );
      })}
    </>
  );
}
