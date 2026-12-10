import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Typography,
} from '@mui/material';
import EditOutlined from '@mui/icons-material/EditOutlined';
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutlineOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import { describeError } from '../api/client';
import type { AssistantProgressPhase, VersionStatus } from '../api/types';
import { STATUS_LABEL } from '../util/format';

/** Атрибуты для внутреннего <input>/<select>/<textarea> поля MUI (data-testid должен попасть на сам элемент). */
export function htmlInput(testId: string, extra: Record<string, unknown> = {}): InputHTMLAttributes<HTMLInputElement> {
  return { 'data-testid': testId, ...extra } as InputHTMLAttributes<HTMLInputElement>;
}

const STATUS_STYLE: Record<VersionStatus, { bg: string; fg: string; border: string; icon: ReactNode }> = {
  DRAFT: { bg: '#E8EFF7', fg: '#334B63', border: '#9BB9D8', icon: <EditOutlined /> },
  PUBLISHED: { bg: '#DDF2E4', fg: '#0F5B2D', border: '#5DB37E', icon: <CheckCircleOutline /> },
  REPLACED: { bg: '#E8EBEF', fg: '#3A4452', border: '#9AA5B4', icon: <HistoryOutlined /> },
};

/** Статус версии: текстовая метка + цвет + значок одновременно. */
export function StatusChip({ status, testId, dark = true }: { status: VersionStatus; testId?: string; dark?: boolean }) {
  const s = STATUS_STYLE[status];
  const darkColors = {
    DRAFT: { bg: '#26384B', fg: '#B6D0F4', border: '#3D536A' },
    PUBLISHED: { bg: '#26372E', fg: '#A8D4B5', border: '#3D6049' },
    REPLACED: { bg: '#303030', fg: '#C0BEBA', border: '#494949' },
  }[status];
  const colors = dark ? darkColors : s;
  return (
    <Chip
      size="small"
      label={STATUS_LABEL[status]}
      icon={s.icon as React.ReactElement}
      data-testid={testId}
      sx={{
        bgcolor: colors.bg,
        color: colors.fg,
        border: `1px solid ${colors.border}`,
        height: 22,
        '& .MuiChip-icon': { color: colors.fg, fontSize: 15 },
      }}
    />
  );
}

export function ErrorAlert({ error, testId = 'error-alert', onClose }: { error: unknown; testId?: string; onClose?: () => void }) {
  if (!error) return null;
  const d = describeError(error);
  return (
    <Alert severity="error" role="alert" data-testid={testId} onClose={onClose} sx={{ mb: 2 }}>
      <AlertTitle sx={{ mb: d.detail || d.fields.length ? 0.5 : 0 }}>{d.title}</AlertTitle>
      {d.detail && <div>{d.detail}</div>}
      {d.fields.length > 0 && (
        <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
          {d.fields.map((f, i) => (
            <li key={i}>{f}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
}

export function Loading({ label = 'Загрузка…', testId = 'loading' }: { label?: string; testId?: string }) {
  return (
    <Box role="status" data-testid={testId} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 2, color: 'text.secondary' }}>
      <CircularProgress size={18} aria-hidden />
      <span>{label}</span>
    </Box>
  );
}

export function BusyBar({ label, testId = 'busy' }: { label: string; testId?: string }) {
  return (
    <Box role="status" data-testid={testId} sx={{ my: 1.5 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
        {label}
      </Typography>
      <LinearProgress aria-label={label} />
    </Box>
  );
}

const PROGRESS_COPY: Record<AssistantProgressPhase, readonly string[]> = {
  WAITING: ['Подключаюсь к обработке вопроса…', 'Запускаю поиск по доступным материалам…'],
  VALIDATING: ['Проверяю доступные документы и права…', 'Уточняю выбранное пространство и дату…'],
  SEARCHING: ['Создаю вектор запроса для поиска…', 'Ищу близкие фрагменты по смыслу…', 'Сопоставляю вопрос с доступными версиями…'],
  PREPARING: ['Собираю найденные выдержки в контекст…', 'Отбираю фрагменты для ответа…', 'Готовлю источники для проверки…'],
  GENERATING: ['Модель формирует ответ по найденным фрагментам…', 'Подготавливаю ответ с опорой на источники…', 'Сверяю найденный контекст с вопросом…'],
  VERIFYING: ['Проверяю ссылки на источники…', 'Сверяю ответ с найденными выдержками…', 'Проверяю, что источники подтверждают ответ…'],
  COMPLETE: ['Ответ готов…'],
};

export function AssistantProgress({
  phase,
  notice,
  testId = 'assistant-progress',
}: {
  phase: AssistantProgressPhase;
  notice?: string | null;
  testId?: string;
}) {
  const [variant, setVariant] = useState(0);
  const messages = PROGRESS_COPY[phase];
  useEffect(() => {
    setVariant(0);
    if (messages.length < 2) return undefined;
    const timer = window.setInterval(() => setVariant((current) => (current + 1) % messages.length), 5000);
    return () => window.clearInterval(timer);
  }, [phase, messages.length]);

  return (
    <Box
      role="status"
      aria-live="polite"
      data-testid={testId}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.25,
        py: 1.5,
        color: 'text.secondary',
      }}
    >
      <Box
        aria-hidden
        data-testid={`${testId}-animation`}
        data-phase={phase}
        sx={{
          width: 32,
          height: 32,
          flex: '0 0 32px',
          display: 'grid',
          placeItems: 'center',
          borderRadius: '50%',
          bgcolor: 'rgba(138,180,248,0.08)',
          color: 'primary.light',
          '& svg': { width: 22, height: 22, overflow: 'visible' },
          '& .progress-stroke': { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
          '& .progress-fill': { fill: 'currentColor' },
          '@keyframes searchPulse': { '0%,100%': { transform: 'scale(0.88)', opacity: 0.62 }, '50%': { transform: 'scale(1.08)', opacity: 1 } },
          '@keyframes lineWrite': { '0%': { transform: 'scaleX(0.25)', opacity: 0.45 }, '65%,100%': { transform: 'scaleX(1)', opacity: 1 } },
          '@keyframes dotThink': { '0%,65%,100%': { transform: 'translateY(0)', opacity: 0.55 }, '30%': { transform: 'translateY(-3px)', opacity: 1 } },
          '@keyframes checkDraw': { from: { strokeDashoffset: 18 }, to: { strokeDashoffset: 0 } },
          '&[data-phase="SEARCHING"] .search-lens': { transformOrigin: '10px 10px', animation: 'searchPulse 1.8s ease-in-out infinite' },
          '&[data-phase="PREPARING"] .write-line': { transformOrigin: 'left center', animation: 'lineWrite 1.8s ease-in-out infinite alternate' },
          '&[data-phase="GENERATING"] .think-dot:nth-of-type(1)': { animation: 'dotThink 1.15s ease-in-out infinite' },
          '&[data-phase="GENERATING"] .think-dot:nth-of-type(2)': { animation: 'dotThink 1.15s ease-in-out 150ms infinite' },
          '&[data-phase="GENERATING"] .think-dot:nth-of-type(3)': { animation: 'dotThink 1.15s ease-in-out 300ms infinite' },
          '&[data-phase="VERIFYING"] .check-mark': { strokeDasharray: 18, animation: 'checkDraw 1.2s ease-out infinite alternate' },
          '@media (prefers-reduced-motion: reduce)': { '& *, & *::before, & *::after': { animation: 'none !important' } },
        }}
      >
        <svg viewBox="0 0 24 24">
          {phase === 'SEARCHING' && <g className="search-lens"><circle className="progress-stroke" cx="10" cy="10" r="5.5" /><path className="progress-stroke" d="m14 14 5 5" /></g>}
          {(phase === 'PREPARING' || phase === 'VALIDATING' || phase === 'WAITING') && <g><rect className="progress-stroke" x="5" y="3.5" width="14" height="17" rx="3" /><path className="progress-stroke write-line" d="M8 9h8" /><path className="progress-stroke write-line" d="M8 13h6" style={{ animationDelay: '180ms' }} /><path className="progress-stroke write-line" d="M8 17h4" style={{ animationDelay: '360ms' }} /></g>}
          {phase === 'GENERATING' && <g><path className="progress-stroke" d="M5 12c1.5-5 4-7 7-7s5.5 2 7 7c-1.5 5-4 7-7 7s-5.5-2-7-7Z" /><circle className="progress-fill think-dot" cx="8" cy="12" r="1.15" /><circle className="progress-fill think-dot" cx="12" cy="12" r="1.15" /><circle className="progress-fill think-dot" cx="16" cy="12" r="1.15" /></g>}
          {phase === 'VERIFYING' && <g><path className="progress-stroke" d="M12 3 19 6v5c0 4.5-2.7 7.7-7 10-4.3-2.3-7-5.5-7-10V6l7-3Z" /><path className="progress-stroke check-mark" d="m8.5 12 2.3 2.3 4.8-5" /></g>}
          {(phase === 'COMPLETE' || phase === 'WAITING') && <circle className="progress-fill" cx="19" cy="19" r="1.4" />}
        </svg>
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography
          variant="body2"
          key={`${phase}-${variant}`}
          data-testid={`${testId}-phase`}
          data-phase={phase}
          sx={{
            animation: 'assistantPhaseIn 240ms ease-out both',
            '@keyframes assistantPhaseIn': {
              from: { opacity: 0, transform: 'translateY(3px)' },
              to: { opacity: 1, transform: 'translateY(0)' },
            },
            '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
          }}
        >
          {messages[variant]}
        </Typography>
        {notice && <Typography variant="caption" role="alert">{notice}</Typography>}
      </Box>
    </Box>
  );
}

export function EmptyState({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <Box data-testid={testId} sx={{ p: 3, textAlign: 'center', color: 'text.secondary' }}>
      {children}
    </Box>
  );
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  confirmTestId: string;
  cancelTestId?: string;
  busy?: boolean;
  error?: unknown;
  onConfirm: () => void;
  onCancel: () => void;
  color?: 'primary' | 'error';
}) {
  const { open, title, children, confirmLabel, confirmTestId, cancelTestId, busy, error, onConfirm, onCancel, color } = props;
  return (
    <Dialog open={open} onClose={busy ? undefined : onCancel} maxWidth="sm" fullWidth aria-labelledby="confirm-title">
      <DialogTitle id="confirm-title">{title}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} testId="confirm-error" />
        {children}
        {busy && <BusyBar label="Выполняется…" />}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onCancel} disabled={busy} data-testid={cancelTestId ?? 'confirm-cancel'}>
          Отмена
        </Button>
        <Button variant="contained" color={color ?? 'primary'} onClick={onConfirm} disabled={busy} data-testid={confirmTestId} autoFocus>
          {confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export const visuallyHidden = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  margin: '-1px',
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
} as const;

export function Mono({ children, maxHeight, testId }: { children: ReactNode; maxHeight?: number | string; testId?: string }) {
  return (
    <Box
      component="pre"
      tabIndex={0}
      data-testid={testId}
      sx={{
        m: 0,
        p: 1.5,
        bgcolor: '#252525',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
        fontSize: 13,
        lineHeight: 1.55,
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        overflow: 'visible',
        maxHeight,
      }}
    >
      {children}
    </Box>
  );
}
