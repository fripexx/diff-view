import type { PlanData } from '@archview/server';
import { useState } from 'react';
import { describePlan } from '@/entities/design';
import { editDraft, useDraft } from '@/features/edit-draft';
import { explore } from '@/features/explore';
import { Icon } from '@/shared/ui';

/** Saves to wherever the browser asks, so the page itself never writes files. */
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/yaml' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export function PlanView({ plan }: { plan: PlanData }) {
  const savedAs = useDraft((state) => state.draft?.savedAs ?? null);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (): void => {
    navigator.clipboard.writeText(plan.text).then(
      () => setCopied('Скопійовано'),
      () => setCopied('Браузер не дав скопіювати, збережіть файл'),
    );
  };
  return (
    <>
      <button className="btn back" onClick={editDraft.hidePlan}>
        <Icon name="arrow-left" />
        До чернетки
      </button>
      <h1>План №{plan.number} зафіксовано</h1>
      <p className="soft">{describePlan(plan)}. Збережений план більше не змінюється.</p>
      <h2>spec.yaml</h2>
      <pre className="code">
        {plan.text
          .trimEnd()
          .split('\n')
          .map((line, index) => (
            <span key={index}>{line}</span>
          ))}
      </pre>
      <button className="go pri" onClick={copy}>
        {copied ?? 'Скопіювати план для агента'}
      </button>
      <button className="go" onClick={() => download('spec.yaml', plan.text)}>
        <Icon name="download" />
        Зберегти файл
      </button>
      {savedAs !== plan.number && (
        <button className="go" onClick={() => void editDraft.openPlan(plan.number)}>
          Зробити чернеткою
        </button>
      )}
      <p className="note">
        Лежить у <code>{plan.file}</code>
      </p>
      <h2>Що далі</h2>
      <p className="soft">Коли код готовий, режим «Ревʼю» порівняє гілку з цим планом.</p>
      <button className="go" onClick={() => explore.setMode('review')}>
        Перейти до ревʼю
      </button>
    </>
  );
}
