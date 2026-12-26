/** Non-breaking space between thousands, as in the CLI. */
export const number = (value: number): string =>
  String(value).replace(/\B(?=(\d{3})+$)/g, ' ');

export const signed = (value: number): string =>
  value > 0 ? `+${number(value)}` : value < 0 ? `−${number(-value)}` : '0';

/** Form of a Ukrainian word for a number: 1 файл, 2 файли, 5 файлів. */
export function pluralWord(value: number, one: string, few: string, many: string): string {
  const tens = value % 100;
  const units = value % 10;
  if (tens >= 11 && tens <= 14) return many;
  return units === 1 ? one : units >= 2 && units <= 4 ? few : many;
}

export const plural = (value: number, one: string, few: string, many: string): string =>
  `${number(value)} ${pluralWord(value, one, few, many)}`;

export const inLines = (value: number): string => plural(value, 'рядок', 'рядки', 'рядків');
export const inFiles = (value: number): string => plural(value, 'файл', 'файли', 'файлів');
export const inImports = (value: number): string =>
  plural(value, 'імпорт', 'імпорти', 'імпортів');

export const classNames = (...names: (string | false | null | undefined)[]): string =>
  names.filter(Boolean).join(' ');
