import { useState, type ChangeEvent } from 'react';
import {
  describePlan,
  operationStatus,
  operationTitle,
  PRESET_TITLES,
  reverse,
} from '@/entities/design';
import { StatusMark, type Project } from '@/entities/review';
import { editDraft, NewModuleForm, useDraft } from '@/features/edit-draft';
import { explore } from '@/features/explore';
import { plural } from '@/shared/lib';
import { Row } from '@/shared/ui';
import { ProblemList } from './Problems';

const PROJECT = 'project';
const CUSTOM = 'custom';
const OWN_LAYERS = 'api, services, storage';

function BasePicker({ project }: { project: Project }) {
  const { draft, library } = useDraft();
  const base = draft?.base;
  const current = base?.type === 'new' ? base.preset : PROJECT;
  const saved =
    base?.type === 'new' && current === CUSTOM ? base.layers.slice(1).join(', ') : OWN_LAYERS;
  const [layers, setLayers] = useState(saved);
  const openCustom = (): void =>
    void editDraft.openBase(CUSTOM, layers.split(',').map((layer) => layer.trim()).filter(Boolean));
  return (
    <>
      <label className="fld" htmlFor="base">
        Що проєктуємо
      </label>
      <select
        id="base"
        className="field"
        value={current}
        onChange={({ target }) => {
          if (target.value === CUSTOM) openCustom();
          else void editDraft.openBase(target.value === PROJECT ? null : target.value);
        }}
      >
        <option value={PROJECT}>
          {project.name}, від {base?.type === 'project' ? base.ref : 'основної гілки'}
        </option>
        {[...library.presets.map((preset) => preset.name), CUSTOM].map((name) => (
          <option key={name} value={name}>
            Новий проєкт: {PRESET_TITLES[name] ?? name}
          </option>
        ))}
      </select>
      {current === CUSTOM && (
        <>
          <label className="fld" htmlFor="own">
            Шари зверху вниз, через кому, латиницею
          </label>
          <input
            id="own"
            className="field"
            value={layers}
            onChange={(event) => setLayers(event.target.value)}
            onBlur={openCustom}
            onKeyDown={(event) => event.key === 'Enter' && openCustom()}
          />
        </>
      )}
    </>
  );
}

function Rules({ project }: { project: Project }) {
  const active = project.problems.filter((problem) => problem.exception === null);
  const fresh = active.filter((problem) => problem.isNew);
  const old = active.filter((problem) => !problem.isNew);
  return (
    <>
      <h2>Перевірка правил</h2>
      {fresh.length === 0 ? (
        <p className="soft">Чернетка не порушує правил.</p>
      ) : (
        <ProblemList project={project} problems={fresh} />
      )}
      {old.length > 0 && (
        <details className="more">
          <summary>
            Старі порушення з {project.data.base}: {old.length}
          </summary>
          <ProblemList project={project} problems={old} />
        </details>
      )}
    </>
  );
}

function Changes() {
  const operations = useDraft((state) => state.draft?.operations ?? []);
  return (
    <>
      <h2>Зміни в чернетці{operations.length > 0 && `: ${operations.length}`}</h2>
      {operations.length === 0 && (
        <p className="soft">
          Поки порожньо. Натисніть «Додати блок» або «+» біля шару в дереві.
        </p>
      )}
      {operations.map((operation) => {
        const title = operationTitle(operation);
        return (
          <div className="op" key={`${operation.type} ${title}`}>
            <StatusMark status={operationStatus(operation)} />
            <code title={title}>
              {title}
              {operation.type === 'describe' && ': опис'}
            </code>
            <button
              className="btn"
              aria-label={`Скасувати: ${title}`}
              onClick={() => void editDraft.apply(reverse(operation))}
            >
              Скасувати
            </button>
          </div>
        );
      })}
    </>
  );
}

function Plans() {
  const plans = useDraft((state) => state.library.plans);
  const load = async ({ target }: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = target.files?.[0];
    if (file) await editDraft.importPlan(await file.text());
    target.value = '';
  };
  return (
    <>
      <h2>Збережені плани{plans.length > 0 && `: ${plans.length}`}</h2>
      {plans.length > 0 && (
        <div className="box">
          {[...plans].reverse().map((plan) => (
            <Row
              key={plan.number}
              icon={<span />}
              extra={plural(plan.changes, 'зміна', 'зміни', 'змін')}
              note={describePlan(plan)}
              onClick={() => void editDraft.showPlan(plan.number)}
            >
              План №{plan.number}
            </Row>
          ))}
        </div>
      )}
      <label className="btn file">
        Відкрити spec.yaml з файлу
        <input type="file" accept=".yaml,.yml" onChange={(event) => void load(event)} />
      </label>
    </>
  );
}

export function DraftPanel({ project }: { project: Project }) {
  const { draft, form, error } = useDraft();
  if (!draft) return null;
  const { operations, savedAs, dropped } = draft;
  const fresh = project.problems.filter((item) => item.isNew && item.exception === null).length;
  return (
    <>
      <h1>Чернетка архітектури</h1>
      <p className="soft">
        Код не змінюється: чернетка й плани лежать у кеші Diff View і зберігаються самі.
      </p>
      <BasePicker project={project} />
      {error !== null && form === null && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {dropped.length > 0 && (
        <p className="note" role="status">
          {`Кроків, які вже неможливі для ${project.data.base} і тому пропущені: ${dropped.length} (`}
          {dropped.map(operationTitle).join(', ')}).
        </p>
      )}
      {form && <NewModuleForm project={project} form={form} onAdded={explore.select} />}
      <Rules project={project} />
      <Changes />
      <button
        className="go pri top"
        disabled={operations.length === 0}
        onClick={() =>
          void (savedAs === null ? editDraft.savePlan() : editDraft.showPlan(savedAs))
        }
      >
        {savedAs !== null
          ? `Відкрити план №${savedAs}`
          : fresh > 0
            ? `Зафіксувати, порушень: ${fresh}`
            : 'Зафіксувати стан'}
      </button>
      {draft.canUndo && operations.length > 0 && (
        <button className="btn wide" onClick={() => void editDraft.clear()}>
          Очистити чернетку
        </button>
      )}
      <Plans />
    </>
  );
}
