import type { ApiError } from '@archview/server';

/** Asks the local server. Throws an error with a text for people. */
export async function request<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const query = new URLSearchParams(params).toString();
  let response: Response;
  try {
    response = await fetch(`/api/${path}${query && `?${query}`}`);
  } catch {
    throw new Error('Сервер не відповідає. Запустіть archview open ще раз.');
  }
  const body: unknown = await response.json();
  if (!response.ok) throw new Error((body as ApiError).error);
  return body as T;
}
