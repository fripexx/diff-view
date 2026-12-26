import { readWorking, type WorkingState } from '@archview/analyzer';
import { operationSchema } from '@archview/core';
import { McpServer } from '@modelcontextprotocol/server';
import { stringify } from 'yaml';
import { z } from 'zod';
import { showOnScreen } from '../screen/remote.js';
import { screenViewSchema } from '../screen/view.js';
import { openProject, type ProjectOptions } from '../project.js';
import {
  tellArchitecture,
  tellChanges,
  tellCheck,
  tellComparison,
  tellDeadEnds,
  tellDraft,
  tellFileChanges,
  tellModule,
} from './answers.js';

const INSTRUCTIONS = `Diff View knows the architecture of this project: layers, modules, links between them and the rules they follow. Modules are named "layer/module", for example "features/share".
Before changing the structure of the code call get_architecture, and get_module for the modules you touch. When there is a plan, read it with get_plan and build exactly what it says. After the work call check with the number of the plan.
A draft is a design that the person sees live on the screen. Change it only when they ask for a design; it never changes code. Only the person saves a draft as a plan.
When the person asks to show something on the screen, use show_on_screen.`;

const EXPLAIN = `Поясни людині, що змінює ця гілка, простими словами українською.

1. Виклич get_changes{{ARGUMENTS}}. Факти бери лише звідти й з коду, який прочитаєш сам.
2. Прочитай код нових і найбільше змінених модулів, щоб зрозуміти мету, а не лише перелік файлів. Якщо задано head, читай його через get_file_changes: на диску може бути інша гілка.
3. Напиши коротко:
   - **Навіщо**: одне-два речення, що зміниться для користувача застосунку або команди.
   - **Що змінилося**: головне за модулями, від найважливішого. Перенесене окремо від нового. Скажи й про важливе з other_files: залежності, маршрути, налаштування.
   - **Архітектура**: нові звʼязки, нові й виправлені порушення правил. Якщо нових порушень немає, так і скажи.
   - **На що дивитися**: де найімовірніша помилка і що варто перевірити руками.
Чого не видно з коду, того не вигадуй: познач як припущення або спитай.`;

const base = z
  .string()
  .regex(/^[^-]/)
  .optional()
  .describe('Branch or commit to compare with; the main branch by default');

/** The server for one project. It never writes to the project, only to the draft in the cache. */
export function createMcpServer(options: ProjectOptions): McpServer {
  const project = openProject(options);
  const server = new McpServer(
    { name: 'archview', version: '0.1.0' },
    { instructions: INSTRUCTIONS },
  );

  const answer = (value: unknown) => ({
    content: [
      { type: 'text' as const, text: typeof value === 'string' ? value : stringify(value, { lineWidth: 0 }) },
    ],
  });
  /** Mistakes are told to the agent as text, so it can correct itself. */
  const guarded =
    <T>(action: (input: T) => unknown) =>
    async (input: T) => {
      try {
        return answer(await action(input));
      } catch (error) {
        return { ...answer((error as Error).message), isError: true };
      }
    };
  const working = (from: string = options.base): WorkingState =>
    readWorking(options.path, { ...options, base: from });
  const reads = { readOnlyHint: true, openWorldHint: false };

  server.registerTool(
    'get_architecture',
    {
      title: 'Architecture',
      description:
        'Layers and modules of the project as they are on the disk now, what every module uses, and the rules of the architecture. Call it before planning a change or choosing a place for new code.',
      inputSchema: z.object({
        layer: z.string().optional().describe('Only this layer, for example "features"'),
      }),
      annotations: reads,
    },
    guarded(({ layer }) => {
      const { head, config } = working();
      const known = config.preset.layers.map((item) => item.name);
      if (layer !== undefined && !known.includes(layer)) {
        throw new Error(`No layer ${layer}. Layers: ${known.join(', ')}`);
      }
      return tellArchitecture(head, config, layer);
    }),
  );

  server.registerTool(
    'get_module',
    {
      title: 'Module',
      description:
        'One module: its files, which imports lead out of it and into it, and its violations. Call it before changing, moving or removing a module.',
      inputSchema: z.object({ module: z.string().describe('Name like "features/share"') }),
      annotations: reads,
    },
    guarded(({ module }) => {
      const found = tellModule(working(), module);
      if (!found) throw new Error(`No module ${module}. get_architecture lists all modules`);
      return found;
    }),
  );

  server.registerTool(
    'get_changes',
    {
      title: 'Changes of a branch',
      description:
        'What a branch changes in the architecture: modules, links, files, new and fixed violations. With head it also lists files outside of the modules, such as package.json and tests. Without head it includes uncommitted work. Use it to review or explain a branch or a pull request.',
      inputSchema: z.object({
        base,
        head: z
          .string()
          .regex(/^[^-]/)
          .optional()
          .describe('Another branch or commit; by default the files on the disk'),
      }),
      annotations: reads,
    },
    guarded(({ base: from = options.base, head }) => {
      if (head === undefined) return tellChanges(working(from));
      const { id, commits, merged, review } = project.reviews.review(from, head);
      const opened = project.reviews.opened(id)!;
      return {
        commits: commits.map((commit) => commit.subject),
        ...(merged ? { note: 'The branch is merged; this is what it had changed' } : {}),
        ...tellChanges({
          ...{ config: opened.config, base: opened.base, head: review.diff.head },
          ...{ diff: review.diff, violations: review.violations },
          otherFiles: review.otherFiles,
        }),
      };
    }),
  );

  server.registerTool(
    'get_dead_ends',
    {
      title: 'Dead ends',
      description:
        'Code that the application never reaches from its top layer or routes: modules, and elements of the shared layer. Tells why, who uses it, what the branch has added or resolved, and where it is not sure. It only informs: never remove code because of it unless the person asks, and check maybe_used first.',
      inputSchema: z.object({
        layer: z.string().optional().describe('Only this layer, for example "shared"'),
        base,
        head: z
          .string()
          .regex(/^[^-]/)
          .optional()
          .describe('Another branch or commit; by default the files on the disk'),
      }),
      annotations: reads,
    },
    guarded(({ layer, base: from = options.base, head }) => {
      const state = (): Parameters<typeof tellDeadEnds>[0] => {
        if (head === undefined) return working(from);
        const { id, review } = project.reviews.review(from, head);
        const { config, base: before } = project.reviews.opened(id)!;
        return { config, base: before, head: review.diff.head, diff: review.diff };
      };
      const found = state();
      const known = found.config.preset.layers.map((item) => item.name);
      if (layer !== undefined && !known.includes(layer)) {
        throw new Error(`No layer ${layer}. Layers: ${known.join(', ')}`);
      }
      return tellDeadEnds(found, layer);
    }),
  );

  server.registerTool(
    'get_file_changes',
    {
      title: 'Changes of a file',
      description:
        'Code of one file that a branch changes: the whole text of a new or removed file, otherwise the changed lines. Use it instead of reading the disk when get_changes was given a head, because the disk may hold another branch.',
      inputSchema: z.object({
        file: z.string().describe('Path as get_changes gives it, for example "src/app/index.ts"'),
        head: z.string().regex(/^[^-]/).describe('The same head as in get_changes'),
        base,
      }),
      annotations: reads,
    },
    guarded(({ file, head, base: from = options.base }) => {
      const opened = project.reviews.opened(project.reviews.review(from, head).id)!;
      const found = tellFileChanges(opened, file);
      if (found === null) throw new Error(`${head} does not change ${file}`);
      return found;
    }),
  );

  server.registerTool(
    'get_draft',
    {
      title: 'Draft',
      description:
        'The design that is open on the screen: its steps and the rules that it breaks. The draft is not code.',
      inputSchema: z.object({}),
      annotations: reads,
    },
    guarded(() => tellDraft(project.design().view())),
  );

  server.registerTool(
    'change_draft',
    {
      title: 'Change the draft',
      description:
        'Changes the design; the person sees it on the screen at once. All steps are applied together or not at all, and one undo takes them back. Answers with the whole draft and the violations it has. Does not touch code. Fix new violations before you finish.',
      inputSchema: z.object({
        steps: z
          .array(operationSchema)
          .default([])
          .describe('Steps in order. Add a module before the links that lead to it. A link may end at an element of the shared layer, shared/ui/Button; prefer that to the whole folder'),
        undo: z.boolean().default(false).describe('Take back the last change instead of steps'),
      }),
      annotations: {
        ...{ readOnlyHint: false, destructiveHint: false },
        ...{ idempotentHint: false, openWorldHint: false },
      },
    },
    guarded(({ steps, undo }) => {
      if (undo === steps.length > 0) throw new Error('Give either steps or undo');
      const design = project.design();
      return tellDraft(undo ? design.undo() : design.apply(steps));
    }),
  );

  server.registerTool(
    'get_plan',
    {
      title: 'Plan',
      description:
        'A saved plan as spec.yaml: modules to add and remove, their purpose and links. Build exactly this. Without a number gives the last plan and lists all of them.',
      inputSchema: z.object({ number: z.int().positive().optional() }),
      annotations: reads,
    },
    guarded(({ number }) => {
      const design = project.design();
      const plans = design.plans();
      const wanted = number ?? plans.at(-1)?.number;
      if (wanted === undefined) {
        throw new Error('No saved plans yet. The person saves a draft as a plan on the screen');
      }
      const { text } = design.readPlan(wanted);
      return number === undefined
        ? `${text}\n# All plans: ${plans.map((plan) => plan.number).join(', ')}\n`
        : text;
    }),
  );

  server.registerTool(
    'check',
    {
      title: 'Check the work',
      description:
        'Checks the files on the disk: violations that are new since the base branch and, with a plan, what is missing, different or not in the plan. Call it when the work is done.',
      inputSchema: z.object({
        plan: z.int().positive().optional().describe('Number of the plan to compare with'),
        base,
      }),
      annotations: reads,
    },
    guarded(({ plan, base: from }) => {
      const state = working(from);
      const checked = tellCheck(state);
      if (plan === undefined) return checked;
      const design = project.design();
      return { ...checked, plan: tellComparison(design.compare(design.readPlan(plan).plan, state)) };
    }),
  );

  server.registerTool(
    'show_on_screen',
    {
      title: 'Show on the screen',
      description:
        'Changes how the open Diff View screen looks: 3D tree or floors, review or design, links, highlight, selected module, open file. Give only what should change. Never touches the draft or files. When no screen is open, gives an address for the person to open.',
      inputSchema: screenViewSchema,
      annotations: {
        ...{ readOnlyHint: false, destructiveHint: false },
        ...{ idempotentHint: true, openWorldHint: false },
      },
    },
    guarded(async (view) => {
      const { screens, address } = await showOnScreen(options, view);
      return {
        shown_on_screens: screens,
        ...(screens > 0 ? {} : { open: address }),
      };
    }),
  );

  server.registerPrompt(
    'explain',
    {
      title: 'Пояснити гілку',
      description: 'Пояснює словами, що змінює гілка або пул-реквест',
      argsSchema: z.object({
        head: z.string().optional().describe('Гілка; типово поточні файли'),
        base: z.string().optional().describe('З чим порівняти; типово основна гілка'),
      }),
    },
    ({ head, base: from }) => {
      const named = Object.entries({ head, base: from }).flatMap(([name, value]) =>
        value ? [`${name}: ${JSON.stringify(value)}`] : [],
      );
      const text = EXPLAIN.replace('{{ARGUMENTS}}', named.length > 0 ? ` (${named.join(', ')})` : '');
      return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] };
    },
  );
  return server;
}
