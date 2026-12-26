/**
 * «Полиця», an invented book exchange. Everything here is made up: modules, sizes, commits.
 * The branch has a bit of everything a review can show: a moved slice, new and removed slices,
 * new violations and an old one, a cycle.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Non-blank lines on main and in the branch. */
type Size = number | [main: number, branch: number];

const MODULES: Record<string, Record<string, Size>> = {
  app: { providers: 120, routes: 90, styles: 60 },
  'pages/home': { ui: 210, model: 60 },
  'pages/catalog': { ui: 260, model: 140 },
  'pages/book': { ui: [240, 310], model: [90, 130] },
  'pages/profile': { ui: 230, model: 110 },
  'pages/chat': { ui: 190, model: 80 },
  'pages/settings': { ui: 170 },
  'pages/search': { ui: 180, model: 120 },
  'widgets/header': { ui: 180, model: 50 },
  'widgets/book-card': { ui: [220, 280], model: [40, 95] },
  'widgets/catalog-grid': { ui: 200, lib: 60 },
  'widgets/reservation-panel': { ui: [0, 260], model: [0, 120] },
  'widgets/reviews': { ui: 160, model: 90 },
  'widgets/map': { ui: 240, lib: 170 },
  'widgets/shelf': { ui: 210, model: 70 },
  'widgets/message-list': { ui: 190, model: 100 },
  'widgets/footer': { ui: 80 },
  'widgets/rate-book': { ui: [90, 0], model: [70, 0], api: [40, 0] },
  'features/auth': { ui: 150, model: 210, api: 120 },
  'features/add-book': { ui: 230, model: 160, api: 80 },
  'features/reserve-book': { ui: [0, 170], model: [0, 240], api: [0, 110] },
  'features/request-book': { ui: [140, 0], model: [130, 0], api: [70, 0] },
  'features/rate-book': { ui: [0, 90], model: [0, 70], api: [0, 40] },
  'features/filter-catalog': { ui: 180, model: 150 },
  'features/send-message': { ui: 110, model: 120, api: 70 },
  'entities/book': { ui: 130, model: [260, 350], api: [120, 150] },
  'entities/user': { ui: 90, model: 220, api: 110 },
  'entities/reservation': { model: [0, 190], api: [0, 90] },
  'entities/review': { ui: 70, model: 90, api: 50 },
  'entities/message': { model: 120, api: 80 },
  'entities/location': { model: 90, lib: 80 },
  'shared/ui': { kit: 420 },
  'shared/api': { client: [180, 215], types: [140, 165] },
  'shared/lib': { utils: 260 },
  'shared/config': { env: 90 },
  'shared/i18n': { locales: 290 },
};

const FILES: Record<string, string[]> = {
  'features/reserve-book/ui': ['ReserveButton.tsx', 'ReserveDialog.tsx'],
  'features/reserve-book/model': ['useReserveBook.ts', 'reserveStore.ts', 'types.ts'],
  'entities/book/ui': ['BookCover.tsx', 'BookTitle.tsx'],
  'entities/book/model': ['book.ts', 'types.ts'],
  'widgets/book-card/ui': ['BookCard.tsx', 'BookCardSkeleton.tsx'],
  'pages/book/ui': ['BookPage.tsx', 'BookTabs.tsx'],
  'shared/api/client': ['http.ts', 'errors.ts'],
  'shared/ui/kit': ['Button.tsx', 'Dialog.tsx', 'Input.tsx'],
  'shared/lib/utils': ['date.ts', 'text.ts', 'array.ts'],
  'shared/i18n/locales': ['uk.ts', 'en.ts'],
  'app/providers': ['withQuery.tsx', 'withTheme.tsx'],
  'app/routes': ['routes.tsx'],
};

/** `from > to imports`, then `+` for links of the branch and `-` for links of main only. */
const LINKS = `
app > pages/home 1
app > pages/catalog 1
app > pages/book 1
app > pages/profile 1
app > shared/config 2
pages/home > widgets/header 1
pages/home > widgets/shelf 2
pages/home > entities/location 1
pages/catalog > widgets/catalog-grid 3
pages/catalog > features/filter-catalog 2
pages/catalog > widgets/map 1
pages/book > widgets/book-card 2
pages/book > widgets/reviews 2
pages/book > widgets/reservation-panel 2 +
pages/book > features/request-book 2 -
pages/book > entities/book 3
pages/profile > widgets/shelf 2
pages/profile > entities/user 3
pages/chat > widgets/message-list 2
pages/chat > features/send-message 2
pages/settings > features/auth 1
pages/settings > entities/user 2
pages/search > widgets/catalog-grid 2
pages/search > features/filter-catalog 2
widgets/header > features/auth 2
widgets/header > entities/user 2
widgets/header > pages/profile 1
widgets/book-card > entities/book 5
widgets/book-card > features/reserve-book 2 +
widgets/reviews > entities/review 3
widgets/reviews > widgets/rate-book 2 -
widgets/reviews > features/rate-book 2 +
widgets/rate-book > entities/review 3 -
widgets/map > entities/location 4
widgets/map > shared/lib 2
widgets/shelf > entities/book 3
widgets/shelf > features/add-book 1
widgets/reservation-panel > features/reserve-book 4 +
widgets/reservation-panel > entities/reservation 3 +
widgets/reservation-panel > shared/ui 5 +
widgets/message-list > entities/message 4
widgets/footer > shared/i18n 1
features/auth > entities/user 4
features/auth > shared/api 2
features/add-book > entities/book 4
features/add-book > shared/ui 5
features/reserve-book > entities/reservation 5 +
features/reserve-book > shared/api 2 +
features/reserve-book > features/auth 1 +
features/reserve-book > entities/book 2 +
features/request-book > entities/book 2 -
features/request-book > entities/message 1 -
features/rate-book > entities/review 3 +
features/filter-catalog > entities/book 2
features/send-message > entities/message 4
features/send-message > shared/api 1
entities/book > features/reserve-book 2 +
entities/book > shared/api 4
entities/user > shared/api 3
entities/review > shared/api 2
entities/reservation > shared/api 3 +
entities/message > shared/api 2
entities/location > shared/lib 2`
  .trim()
  .split('\n')
  .map((line) => {
    const [, from = '', to = '', count, mark = ''] =
      /^(\S+) > (\S+) (\d+) ?([+-]?)$/.exec(line) ?? [];
    return { from, to, count: Number(count), mark };
  });

export const COMMITS = [
  'перенести rate-book у features',
  'додати сутність reservation',
  'замінити request-book на reserve-book',
  'підключити бронювання в інтерфейсі',
];
export const BASE = 'main';
export const HEAD = 'feat/reserve-book';

/** Number of the commit that switches a module to its state in the branch. */
const CHANGED_IN: Record<string, number> = {
  'features/rate-book': 1,
  'widgets/rate-book': 1,
  'widgets/reviews': 1,
  'entities/reservation': 2,
  'shared/api': 2,
  'features/request-book': 3,
  'features/reserve-book': 3,
  'entities/book': 3,
};

const pascal = (name: string): string =>
  name.replace(/(?:^|-)(\w)/g, (_, letter: string) => letter.toUpperCase());

/** A prefix for the names in a file: unique, or git would take one file for another. */
function stemOf(module: string, path: string): string {
  const name = pascal(`${module.split('/').at(-1)}-${path.replace(/^.*\/|\.\w+$/g, '')}`);
  return `${name[0]?.toLowerCase()}${name.slice(1)}`;
}

function filesOf(module: string, segment: string): string[] {
  const known = FILES[`${module}/${segment}`];
  if (known) return known;
  const name = pascal(module.split('/').at(-1) ?? module);
  if (segment === 'ui') return [`${name}.tsx`, `${name}Item.tsx`];
  if (segment === 'model') return [`use${name}.ts`, 'types.ts'];
  if (segment === 'api') return [`${name[0]?.toLowerCase()}${name.slice(1)}Api.ts`, 'dto.ts'];
  return [`${segment}.ts`];
}

const at = (size: Size, inBranch: boolean): number =>
  typeof size === 'number' ? size : size[inBranch ? 1 : 0];

const filler = (stem: string, line: number): string =>
  line % 4 === 0
    ? `// ${stem}: крок ${line / 4 + 1}`
    : `export const ${stem}${line} = (value: number) => value * ${(line * 7) % 97} + ${stem.length + line};`;

/** All files of the project after a number of commits of the branch; 0 is main. */
export function shelfFiles(commits: number): Record<string, string> {
  const inBranch = (module: string): boolean =>
    commits >= (CHANGED_IN[module] ?? COMMITS.length);
  const result: Record<string, string> = {
    'package.json': `${JSON.stringify({ name: 'polytsia', private: true, dependencies: { react: '^19.0.0' } }, null, 2)}\n`,
    'tsconfig.json': `${JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }, null, 2)}\n`,
    'README.md': '# Полиця\n\nВигаданий проєкт для перевірки Diff View.\n',
    '.archviewignore': 'src/shared/generated/\n',
    'src/shared/generated/schema.ts': 'export type Schema = unknown;\n',
  };
  const exists = (module: string): boolean =>
    Object.values(MODULES[module] ?? {}).some((size) => at(size, inBranch(module)) > 0);

  for (const [module, segments] of Object.entries(MODULES)) {
    if (!exists(module)) continue;
    // Two sides of a link may change in different commits: it appears once both are there.
    const links = LINKS.filter(
      ({ from, to, mark }) =>
        from === module &&
        exists(to) &&
        (mark === '' || inBranch(from) === (mark === '+')),
    );
    const statements = links.flatMap(({ to, count }) =>
      Array.from({ length: count }, (_, index) => ({ to, index })),
    );
    const files = Object.entries(segments).flatMap(([segment, size]) => {
      const lines = at(size, inBranch(module));
      if (lines === 0) return [];
      const names = filesOf(module, segment);
      const share = Math.floor(at(size, false) / names.length) || Math.floor(lines / names.length);
      // The first file takes the rest, so growth shows up in one file.
      return names.map((name, index) => ({
        path: `${segment}/${name}`,
        lines: index === 0 ? lines - share * (names.length - 1) : share,
      }));
    });

    for (const [index, file] of files.entries()) {
      const stem = stemOf(module, file.path);
      const own = statements.filter((_, number) => number % files.length === index);
      const imports = own.map(({ to, index: number }) => {
        const name = pascal(to.split('/').at(-1) ?? to);
        return `import { ${name} as ${name}${number} } from '@/${to}';`;
      });
      const body = Array.from({ length: file.lines - imports.length }, (_, line) =>
        filler(stem, line),
      );
      result[`src/${module}/${file.path}`] = [...imports, '', ...body, ''].join('\n');
    }
    if (module !== 'app') {
      const [first] = files;
      const name = pascal(module.split('/').at(-1) ?? module);
      const source = first?.path.replace(/\.\w+$/, '') ?? '';
      const stem = stemOf(module, first?.path ?? '');
      result[`src/${module}/index.ts`] = `export { ${stem}1 as ${name} } from './${source}';\n`;
    }
  }
  return result;
}

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Diff View demo',
  GIT_AUTHOR_EMAIL: 'demo@example.com',
  GIT_COMMITTER_NAME: 'Diff View demo',
  GIT_COMMITTER_EMAIL: 'demo@example.com',
};

/** Writes the project as a git repository with `main` and the branch. Replaces the folder. */
export function createShelf(folder: string): void {
  const marker = join(folder, '.git', 'archview-demo');
  if (existsSync(folder) && !existsSync(marker)) {
    throw new Error(`Папка вже існує і це не демо: ${folder}`);
  }
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const git = (args: string[], step = 0): void => {
    const date = `2026-01-0${step + 1}T12:00:00Z`;
    execFileSync('git', ['-C', folder, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
      stdio: 'pipe',
      env: { ...process.env, ...IDENTITY, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
  };
  git(['init', '-q', '-b', BASE]);
  writeFileSync(marker, '');
  let previous: Record<string, string> = {};
  for (let step = 0; step <= COMMITS.length; step += 1) {
    if (step === 1) git(['checkout', '-q', '-b', HEAD]);
    const files = shelfFiles(step);
    for (const path of Object.keys(previous)) if (!(path in files)) rmSync(join(folder, path));
    for (const [path, content] of Object.entries(files)) {
      if (previous[path] === content) continue;
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), content);
    }
    previous = files;
    git(['add', '-A']);
    git(['commit', '-q', '-m', COMMITS[step - 1] ?? 'обмін книжками'], step);
  }
}
