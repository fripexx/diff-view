import type { ApiError } from '@archview/server';

async function ask<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, options);
  } catch {
    throw new Error('Сервер не відповідає. Запустіть archview open ще раз.');
  }
  const body: unknown = await response.json();
  if (!response.ok) throw new Error((body as ApiError).error);
  return body as T;
}

/** Asks the local server. Throws an error with a text for people. */
export function request<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const query = new URLSearchParams(params).toString();
  return ask(`${path}${query && `?${query}`}`);
}

export const send = <T>(path: string, body: unknown): Promise<T> =>
  ask(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

let source: EventSource | null = null;
let listeners = 0;

/**
 * Calls `listener` with every event of a kind. All listeners share one connection, and the browser
 * restores it by itself; `open` comes every time that happens.
 */
export function listen(event: string, listener: (data: string) => void): () => void {
  source ??= new EventSource('/api/events');
  const shared = source;
  listeners += 1;
  const onEvent = (message: Event): void =>
    listener(message instanceof MessageEvent ? String(message.data) : '');
  shared.addEventListener(event, onEvent);
  return () => {
    shared.removeEventListener(event, onEvent);
    listeners -= 1;
    if (listeners > 0) return;
    shared.close();
    source = null;
  };
}
