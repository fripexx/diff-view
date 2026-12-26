import { describe, expect, it } from 'vitest';
import { firstParagraph } from '../src/readme.js';

describe('firstParagraph', () => {
  it('takes the paragraph after the heading', () => {
    expect(firstParagraph('Вступ.\n\n# Назва\n\nПерший\nабзац.\n\nДругий.')).toBe('Перший абзац.');
    expect(firstParagraph('\uFEFFНазва\r\n=====\r\nАбзац.\r\n')).toBe('Абзац.');
    expect(firstParagraph('Лише абзац.')).toBe('Лише абзац.');
  });

  it('skips what is not a paragraph', () => {
    const text = [
      '---\ntitle: x\n---',
      '# Назва',
      '[![build](a.svg)](b) ![](c.png)',
      '<!-- примітка\n\nдля себе -->',
      '- список',
      '| a | b |\n|---|---|',
      '> цитата',
      '```ts\nconst code = 1;\n\nmore\n```',
      '***',
      'Ось він.',
    ];
    expect(firstParagraph(text.join('\n\n'))).toBe('Ось він.');
    expect(firstParagraph('# Назва\n\n- лише список')).toBeNull();
    expect(firstParagraph('')).toBeNull();
  });

  it('leaves words without markup', () => {
    expect(
      firstParagraph(
        'Один **жирний**, *курсив*, _ще_ snake_case_name, [посилання](https://a.b) і `Map<string, *T*>` &amp; <b>тег</b>.',
      ),
    ).toBe('Один жирний, курсив, ще snake_case_name, посилання і Map<string, *T*> & тег.');
    expect(firstParagraph('Сума 2 * 3 * 4 і \\*зірка\\*')).toBe('Сума 2 * 3 * 4 і *зірка*');
  });

  it('does not let a script through as markup', () => {
    const text = firstParagraph('Привіт <img src=x onerror="alert(1)"> <script>alert(1)</script>');
    expect(text).not.toContain('<');
  });

  it('cuts a text that is too long', () => {
    expect(firstParagraph('слово '.repeat(1000))).toHaveLength(2000);
  });
});
