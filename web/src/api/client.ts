import type { Problem, TokenResponse } from './types';

const BASE = '/api/v1';
const TOKEN_STORAGE_KEY = 'versadoc-auth';

let accessToken: string | null = null;
let refreshToken: string | null = null;
let sessionExpiredHandler: (() => void) | null = null;
let refreshing: Promise<boolean> | null = null;

export class ApiError extends Error {
  status: number;
  problem?: Problem;
  constructor(status: number, message: string, problem?: Problem) {
    super(message);
    this.status = status;
    this.problem = problem;
  }
}

export function setTokens(t: TokenResponse | null): void {
  if (!t) {
    accessToken = null;
    refreshToken = null;
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    return;
  }
  accessToken = t.accessToken;
  if (t.refreshToken) refreshToken = t.refreshToken;
  sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify({
    accessToken,
    refreshToken,
  }));
}

export function restoreTokens(): boolean {
  const saved = sessionStorage.getItem(TOKEN_STORAGE_KEY);
  if (!saved) return false;
  try {
    const tokens = JSON.parse(saved) as Partial<TokenResponse>;
    if (typeof tokens.accessToken !== 'string' || typeof tokens.refreshToken !== 'string') {
      setTokens(null);
      return false;
    }
    accessToken = tokens.accessToken;
    refreshToken = tokens.refreshToken;
    return true;
  } catch {
    setTokens(null);
    return false;
  }
}

export function hasToken(): boolean {
  return accessToken !== null;
}

export function onSessionExpired(handler: (() => void) | null): void {
  sessionExpiredHandler = handler;
}

type Query = Record<string, string | number | boolean | null | undefined>;

interface Options {
  query?: Query;
  json?: unknown;
  form?: FormData;
  /** Запрос без заголовка Authorization и без попытки обновления токена. */
  anonymous?: boolean;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: Query): string {
  const params = new URLSearchParams();
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
    }
  }
  const qs = params.toString();
  return BASE + path + (qs ? `?${qs}` : '');
}

async function tryRefresh(): Promise<boolean> {
  if (!refreshToken) return false;
  if (!refreshing) {
    const token = refreshToken;
    refreshing = (async () => {
      try {
        const res = await fetch(BASE + '/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ refreshToken: token }),
        });
        if (!res.ok) return false;
        setTokens((await res.json()) as TokenResponse);
        return true;
      } catch {
        return false;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

async function send(method: string, path: string, opts: Options): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json, application/problem+json' };
  let body: BodyInit | undefined;
  if (opts.form) {
    body = opts.form; // Content-Type с boundary выставит браузер
  } else if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  }
  if (!opts.anonymous && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  try {
    return await fetch(buildUrl(path, opts.query), { method, headers, body, signal: opts.signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiError(0, 'Сервер недоступен');
  }
}

async function toError(res: Response): Promise<ApiError> {
  let problem: Problem | undefined;
  try {
    const text = await res.text();
    if (text) problem = JSON.parse(text) as Problem;
  } catch {
    problem = undefined;
  }
  return new ApiError(res.status, problem?.title ?? res.statusText, problem);
}

async function execute(method: string, path: string, opts: Options): Promise<Response> {
  let res = await send(method, path, opts);
  if (res.status === 401 && !opts.anonymous) {
    if (await tryRefresh()) {
      res = await send(method, path, opts);
    }
    if (res.status === 401) {
      setTokens(null);
      sessionExpiredHandler?.();
    }
  }
  if (!res.ok) throw await toError(res);
  return res;
}

export async function api<T>(method: string, path: string, opts: Options = {}): Promise<T> {
  const res = await execute(method, path, opts);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const get = <T>(path: string, query?: Query, signal?: AbortSignal) =>
  api<T>('GET', path, { query, signal });
export const post = <T>(path: string, json?: unknown) => api<T>('POST', path, { json });
export const put = <T>(path: string, json?: unknown) => api<T>('PUT', path, { json });
export const patch = <T>(path: string, json?: unknown) => api<T>('PATCH', path, { json });
export const del = <T = void>(path: string) => api<T>('DELETE', path);

export async function streamPost(
  path: string,
  json: unknown,
  onEvent: (event: string, data: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await execute('POST', path, { json, signal });
  if (!res.body) throw new ApiError(0, 'Пустой поток ответа');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName = 'message';
  let dataLines: string[] = [];
  const dispatch = () => {
    if (dataLines.length) onEvent(eventName, dataLines.join('\n'));
    eventName = 'message';
    dataLines = [];
  };
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line) { dispatch(); continue; }
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') eventName = value;
      else if (field === 'data') dataLines.push(value);
    }
    if (done) break;
  }
  if (buffer.startsWith('data:')) dataLines.push(buffer.slice(5).replace(/^ /, ''));
  dispatch();
}

export async function login(email: string, password: string): Promise<TokenResponse> {
  const t = await api<TokenResponse>('POST', '/auth/login', { json: { email, password }, anonymous: true });
  setTokens(t);
  return t;
}

/** Скачивание файла с заголовком Authorization (прямая ссылка не передала бы токен). */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const res = await execute('GET', path, {});
  const blob = await res.blob();
  let name = fallbackName;
  const cd = res.headers.get('Content-Disposition');
  if (cd) {
    const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
    const plain = /filename="?([^";]+)"?/i.exec(cd);
    try {
      if (star) name = decodeURIComponent(star[1]);
      else if (plain) name = plain[1];
    } catch {
      /* оставляем имя по умолчанию */
    }
  }
  saveBlob(blob, name);
}

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Понятное сообщение об ошибке: причина и способ исправления. */
export function describeError(e: unknown): { title: string; detail?: string; fields: string[] } {
  if (e instanceof ApiError) {
    const p = e.problem;
    const fields = (p?.errors ?? [])
      .map((x) => [x.field, x.message].filter(Boolean).join(': '))
      .filter(Boolean);
    let hint: string | undefined;
    switch (e.status) {
      case 0:
        return { title: 'Сервер недоступен', detail: 'Проверьте подключение к сети и повторите попытку.', fields };
      case 400:
        hint = 'Проверьте введённые данные и исправьте отмеченные поля.';
        break;
      case 403:
        hint = 'У вас нет прав на это действие. Обратитесь к администратору рабочего пространства.';
        break;
      case 404:
        hint = 'Объект не найден или недоступен. Вернитесь к списку и выберите его заново.';
        break;
      case 409:
        hint = 'Действие конфликтует с текущим состоянием данных. Обновите страницу и повторите.';
        break;
      case 413:
        hint = 'Файл слишком велик. Уменьшите размер файла или загрузите текст.';
        break;
      case 415:
        hint = 'Формат файла не поддерживается. Используйте DOCX, PDF, TXT или MD.';
        break;
      case 429:
        hint = 'Слишком много запросов. Подождите немного и повторите.';
        break;
      default:
        if (e.status >= 500) hint = 'Сервис временно недоступен. Повторите попытку позже.';
    }
    return {
      title: p?.title || `Ошибка ${e.status}`,
      detail: [p?.detail, fields.length ? undefined : hint].filter(Boolean).join(' ') || undefined,
      fields,
    };
  }
  return { title: 'Непредвиденная ошибка', detail: 'Обновите страницу и повторите действие.', fields: [] };
}
