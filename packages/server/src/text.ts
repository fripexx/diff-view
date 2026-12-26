export const number = (value: number): string =>
  String(value).replace(/\B(?=(\d{3})+$)/g, ' ');

/** Ukrainian plural: 1 файл, 2 файли, 5 файлів. */
export function plural(value: number, one: string, few: string, many: string): string {
  const tens = value % 100;
  const units = value % 10;
  const teen = tens >= 11 && tens <= 14;
  const word = teen ? many : units === 1 ? one : units >= 2 && units <= 4 ? few : many;
  return `${number(value)} ${word}`;
}

export const inFiles = (value: number): string => plural(value, 'файл', 'файли', 'файлів');
export const inLines = (value: number): string => plural(value, 'рядок', 'рядки', 'рядків');
export const inImports = (value: number): string => plural(value, 'імпорт', 'імпорти', 'імпортів');

/** Path of a node by its id. */
export const pathOf = (id: string): string => id.replace(/^\w+:/, '');
