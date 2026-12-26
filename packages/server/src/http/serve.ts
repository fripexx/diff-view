import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { serve, type ServerType } from '@hono/node-server';
import { announce } from '../screen/remote.js';
import { createApp, type AppOptions } from './app.js';

const DEFAULT_PORT = 4400;

export interface RunningServer {
  url: string;
  port: number;
  close: () => Promise<void>;
}

/** Listens on 127.0.0.1 only. A busy default port is replaced by a free one. */
export async function startServer(
  options: Omit<AppOptions, 'port'>,
  wanted?: number,
): Promise<RunningServer> {
  let port = 0;
  const app = createApp({ ...options, port: () => port });
  const listen = (at: number): Promise<ServerType> =>
    new Promise((done, fail) => {
      const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: at }, () => {
        server.off('error', fail);
        done(server);
      });
      server.once('error', fail);
    });

  let server: ServerType;
  try {
    server = await listen(wanted ?? DEFAULT_PORT);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    if (wanted !== undefined) throw new Error(`Порт ${wanted} уже зайнятий`);
    server = await listen(0);
  }
  port = (server.address() as AddressInfo).port;
  const forget = announce(options.path, port, options.cacheFolder);
  return {
    port,
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise((done) => {
        forget();
        server.close(() => done());
        // Pages keep a connection for news.
        if ('closeAllConnections' in server) server.closeAllConnections();
      }),
  };
}

/** Opens the default browser. A failure is not an error: the address is printed anyway. */
export function openBrowser(url: string): void {
  const [command, ...args] =
    process.platform === 'win32'
      ? ['rundll32', 'url.dll,FileProtocolHandler', url]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', url];
  const child = spawn(command!, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}
