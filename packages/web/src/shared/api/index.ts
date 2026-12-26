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

/** Calls `listener` with every event of a kind. The browser connects again by itself. */
export function listen(path: string, event: string, listener: (data: string) => void): () => void {
  const source = new EventSource(`/api/${path}`);
  source.addEventListener(event, (message) => listener(String(message.data)));
  return () => source.close();
}
