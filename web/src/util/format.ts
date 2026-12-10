import type { AnswerStatus, ChangeKind, Role, VersionStatus } from '../api/types';

const dateFmt = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : dateFmt.format(d);
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : dateTimeFmt.format(d);
}

export function isoDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const STATUS_LABEL: Record<VersionStatus, string> = {
  DRAFT: 'Черновик',
  PUBLISHED: 'Опубликована',
  REPLACED: 'Заменена',
};

export const ROLE_LABEL: Record<Role, string> = {
  READER: 'Читатель',
  AUTHOR: 'Автор',
  ADMIN: 'Администратор',
};

export const KIND_LABEL: Record<ChangeKind, string> = {
  MAJOR: 'Существенное',
  MINOR: 'Небольшое',
};

export const ANSWER_STATUS_LABEL: Record<AnswerStatus, string> = {
  ANSWER: 'Ответ со ссылками',
  REFUSAL: 'Нет данных для ответа',
  FRAGMENTS_ONLY: 'Найдены только фрагменты',
};

/** Следующий номер версии по виду изменения (для подсказки в форме; окончательно номер назначает сервер). */
export function nextNumber(latest: string | undefined, kind: ChangeKind): string {
  if (!latest) return '1.0';
  const [maj, min] = latest.split('.').map((x) => parseInt(x, 10));
  if (Number.isNaN(maj)) return '—';
  return kind === 'MAJOR' ? `${maj + 1}.0` : `${maj}.${(Number.isNaN(min) ? 0 : min) + 1}`;
}

/** Ячейка CSV: защита от выполнения формул в Excel и экранирование. */
export function csvCell(v: string | number | null | undefined): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
