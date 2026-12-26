import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const COMMAND = fileURLToPath(new URL('../../bin/archview.js', import.meta.url));
/** Seconds. A check takes about one. */
const HOOK_TIMEOUT = 30;

/** Settings for Claude Code with the paths of this computer. Only printed, never installed. */
export function claudeSettings(path: string, base: string) {
  const root = resolve(path);
  // `node` with arguments needs no shell, so it is the same on every system.
  const run = (command: string) => ({
    command: 'node',
    args: [COMMAND, command, root, ...(base === 'main' ? [] : ['--base', base])],
  });
  return {
    mcp: { mcpServers: { archview: { type: 'stdio', ...run('mcp') } } },
    hooks: {
      hooks: {
        PostToolUse: [
          {
            matcher: 'Edit|Write',
            hooks: [{ type: 'command', ...run('hook'), timeout: HOOK_TIMEOUT }],
          },
        ],
      },
    },
  };
}

export function formatSettings(path: string, base: string): string {
  const { mcp, hooks } = claudeSettings(path, base);
  return `Нічого не встановлено. Скопіюй сам, що потрібно.

.mcp.json у корені проєкту, інструменти для Claude Code:

${JSON.stringify(mcp, null, 2)}

.claude/settings.json у проєкті, перевірка після кожної правки:

${JSON.stringify(hooks, null, 2)}

Щоб спробувати без змін у проєкті, збережи обидва тексти деінде і запусти в папці проєкту:

  claude --mcp-config <файл з mcpServers> --settings <файл з hooks>`;
}
