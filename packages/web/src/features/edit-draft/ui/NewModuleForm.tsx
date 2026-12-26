import { useEffect, useRef, useState, type FormEvent } from 'react';
import { cleanName, findNameProblem } from '@/entities/design';
import { StatusMark, type Project } from '@/entities/review';
import { editDraft, findDraftModule, useDraft, type NewModule } from '../model/store';
import { TargetSelect, useTargets } from './TargetSelect';

interface NewModuleFormProps {
  project: Project;
  form: NewModule;
  onAdded: (id: string) => void;
}

export function NewModuleForm({ project, form, onAdded }: NewModuleFormProps) {
  const [problem, setProblem] = useState<string | null>(null);
  const error = useDraft((state) => state.error);
  const field = useRef<HTMLInputElement>(null);
  const layers = project.data.layers;
  const core = project.layers.find((layer) => layer.isCore)?.name;
  // Rules look only at the layer, so any free name gives the right answer.
  const targets = useTargets(`${form.layer}/new-module-0`);

  useEffect(() => field.current?.focus(), [form.layer]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const name = cleanName(form.name);
    const module = `${form.layer}/${name}`;
    const found =
      findNameProblem(name) ?? (findDraftModule(module) ? `Модуль ${module} уже є.` : null);
    setProblem(found);
    if (found !== null) {
      field.current?.focus();
      return;
    }
    const about = form.about.trim();
    const isAdded = await editDraft.apply(
      { type: 'add-module', module, ...(about === '' ? {} : { about }) },
      ...form.dependsOn.map((to) => ({ type: 'add-link' as const, from: module, to })),
    );
    if (!isAdded) return;
    editDraft.stopAdding();
    const id = findDraftModule(module);
    if (id !== null) onAdded(id);
  };

  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="new-layer">Шар</label>
      <select
        id="new-layer"
        value={form.layer}
        onChange={(event) => editDraft.changeForm({ layer: event.target.value })}
      >
        {layers
          .filter((layer, index) => layer !== core && !(index === 0 && core === undefined))
          .map((layer) => (
            <option key={layer}>{layer}</option>
          ))}
      </select>
      <label htmlFor="new-name">Назва</label>
      <input
        ref={field}
        id="new-name"
        placeholder="wishlist"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-describedby="new-problem"
        value={form.name}
        onChange={(event) => editDraft.changeForm({ name: event.target.value })}
      />
      <label htmlFor="new-about">Що робить і який має вигляд</label>
      <textarea
        id="new-about"
        rows={2}
        value={form.about}
        onChange={(event) => editDraft.changeForm({ about: event.target.value })}
      />
      <label htmlFor="new-target">Від чого залежить</label>
      <TargetSelect
        id="new-target"
        targets={targets}
        except={form.dependsOn}
        onPick={(module) => editDraft.changeForm({ dependsOn: [...form.dependsOn, module] })}
      />
      {form.dependsOn.map((module) => {
        const breaks = targets.find((target) => target.module === module)?.breaks ?? [];
        return (
          <div className="op" key={module} title={breaks.map((rule) => rule.title).join('. ')}>
            <StatusMark status={breaks.length > 0 ? 'bad' : 'added'} />
            <code>{module}</code>
            <button
              type="button"
              className="btn"
              onClick={() =>
                editDraft.changeForm({ dependsOn: form.dependsOn.filter((item) => item !== module) })
              }
            >
              Прибрати
            </button>
          </div>
        );
      })}
      <p className="err" id="new-problem" role="alert">
        {problem ?? error}
      </p>
      <div className="two">
        <button className="go pri">Додати в чернетку</button>
        <button type="button" className="btn" onClick={editDraft.stopAdding}>
          Закрити
        </button>
      </div>
    </form>
  );
}
