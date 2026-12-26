import type { Operation, PlanItem } from '@archview/core';
import type { PlanInfo } from '@archview/server';
import type { Status } from '@/shared/scene';

/** The step that takes another one back. */
export function reverse(operation: Operation): Operation {
  switch (operation.type) {
    case 'add-module':
      return { type: 'remove-module', module: operation.module };
    case 'remove-module':
      return { type: 'add-module', module: operation.module };
    case 'add-link':
      return { ...operation, type: 'remove-link' };
    case 'remove-link':
      return { ...operation, type: 'add-link' };
    case 'describe':
      return { ...operation, about: '' };
  }
}

export const operationStatus = ({ type }: Operation | PlanItem): Status =>
  type === 'describe' ? 'changed' : type.startsWith('add') ? 'added' : 'removed';

export const operationTitle = (operation: Operation | PlanItem): string =>
  'module' in operation ? operation.module : `${operation.from} → ${operation.to}`;

/** What the draft says about a module. */
export function aboutOf(operations: readonly Operation[], module: string): string {
  for (const operation of operations) {
    if (operation.type !== 'add-module' && operation.type !== 'describe') continue;
    if (operation.module === module) return operation.about ?? '';
  }
  return '';
}

const MODULE_NAME = /^[a-z0-9][a-z0-9-]*$/;

export const cleanName = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');

/** What is wrong with the name of a new module, or null. */
export function findNameProblem(name: string): string | null {
  if (name === '') return 'Вкажіть назву.';
  return MODULE_NAME.test(name) ? null : 'Лише латинські літери, цифри й дефіс.';
}

export const PRESET_TITLES: Record<string, string> = {
  fsd: 'FSD',
  hexagonal: 'гексагональна',
  clean: 'Clean Architecture',
  layered: 'шарова',
  custom: 'власні шари',
};

const dates = new Intl.DateTimeFormat('uk', {
  ...{ day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' },
});

export const describePlan = ({ created, base }: PlanInfo): string =>
  `${'ref' in base ? `від ${base.ref}` : 'новий проєкт'}, ${dates.format(new Date(created))}`;
