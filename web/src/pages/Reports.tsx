import { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import FileDownload from '@mui/icons-material/FileDownload';
import { get, saveBlob } from '../api/client';
import type { ActivityRow, SummaryReport, VersionStatus } from '../api/types';
import { EmptyState, ErrorAlert, Loading, StatusChip, htmlInput } from '../components/common';
import { PageLayout, SideTitle } from '../components/PageLayout';
import { STATUS_LABEL, csvCell, formatDate, isoDate } from '../util/format';
import { useLoad } from '../util/useLoad';

const STATUS_ORDER: VersionStatus[] = ['PUBLISHED', 'DRAFT', 'REPLACED'];
const num = new Intl.NumberFormat('ru-RU');
const pct = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });

function defaultRange() {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - 29);
  return { from: isoDate(from), to: isoDate(to) };
}

function Metric({ label, value, testId, note }: { label: string; value: string; testId: string; note?: string }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.5, flex: 1, minWidth: 140 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="h2" component="p" data-testid={testId} sx={{ my: 0.25 }}>
        {value}
      </Typography>
      {note && (
        <Typography variant="caption" color="text.secondary">
          {note}
        </Typography>
      )}
    </Paper>
  );
}

export function ReportsPage() {
  const init = useMemo(defaultRange, []);
  const [from, setFrom] = useState(init.from);
  const [to, setTo] = useState(init.to);
  const rangeError = !from || !to ? 'Укажите начало и конец периода.' : from > to ? 'Начало периода не может быть позже его конца.' : null;
  const ready = !rangeError;

  const summary = useLoad(() => (ready ? get<SummaryReport>('/admin/reports/summary', { from, to }) : Promise.resolve(undefined)), [from, to, ready]);
  const activity = useLoad(() => (ready ? get<ActivityRow[]>('/admin/reports/activity', { from, to }) : Promise.resolve(undefined)), [from, to, ready]);

  const rows = activity.data ?? [];
  const totals = rows.reduce((a, r) => ({ saved: a.saved + (r.versionsSaved ?? 0), published: a.published + (r.versionsPublished ?? 0) }), { saved: 0, published: 0 });
  const a = summary.data?.assistant;
  const loading = summary.loading || activity.loading;

  function exportCsv() {
    const lines: string[] = [];
    lines.push(['Отчёт VersaDoc', `за период ${formatDate(from)} — ${formatDate(to)}`].map(csvCell).join(';'));
    lines.push('');
    lines.push(['Версии по статусам', 'Версий', 'Документов'].map(csvCell).join(';'));
    for (const s of STATUS_ORDER) {
      const v = summary.data?.versions.find((x) => x.status === s);
      if (v) lines.push([STATUS_LABEL[s], v.versions, v.documents].map(csvCell).join(';'));
    }
    lines.push('');
    lines.push(['Ассистент', 'Значение'].map(csvCell).join(';'));
    if (a) {
      lines.push(['Вопросов', a.questions].map(csvCell).join(';'));
      lines.push(['Ответов', a.answers].map(csvCell).join(';'));
      lines.push(['Отказов', a.refusals].map(csvCell).join(';'));
      lines.push(['Доля отказов, %', a.refusalPercent === null || a.refusalPercent === undefined ? '' : pct.format(a.refusalPercent)].map(csvCell).join(';'));
    }
    lines.push('');
    lines.push(['Пространство', 'Автор', 'Версий сохранено', 'Версий опубликовано'].map(csvCell).join(';'));
    for (const r of rows) lines.push([r.workspace, r.author, r.versionsSaved, r.versionsPublished].map(csvCell).join(';'));
    lines.push(['Итого', '', totals.saved, totals.published].map(csvCell).join(';'));
    // BOM нужен, чтобы Excel распознал UTF-8
    const blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    saveBlob(blob, `versadoc-report-${from}_${to}.csv`);
  }

  const sidebar = (
    <Box component="form" role="search" aria-label="Период отчёта" onSubmit={(e) => e.preventDefault()} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <SideTitle>Период</SideTitle>
      <TextField
        label="С даты"
        type="date"
        value={from}
        onChange={(e) => setFrom(e.target.value)}
        slotProps={{ inputLabel: { shrink: true }, htmlInput: htmlInput('report-from', { max: to || undefined }) }}
      />
      <TextField
        label="По дату"
        type="date"
        value={to}
        onChange={(e) => setTo(e.target.value)}
        slotProps={{ inputLabel: { shrink: true }, htmlInput: htmlInput('report-to', { min: from || undefined }) }}
      />
      <Button variant="outlined" onClick={() => { setFrom(init.from); setTo(init.to); }} data-testid="report-reset">
        Последние 30 дней
      </Button>
      {rangeError && (
        <Alert severity="warning" data-testid="report-range-error">
          {rangeError}
        </Alert>
      )}
    </Box>
  );

  return (
    <PageLayout
      sidebar={sidebar}
      sidebarLabel="Период отчёта"
      title="Отчёты"
      actions={
        <Button variant="contained" startIcon={<FileDownload />} onClick={exportCsv} disabled={!ready || loading || !summary.data} data-testid="report-export-csv">
          Выгрузить в CSV
        </Button>
      }
    >
      <ErrorAlert error={summary.error} testId="report-summary-error" />
      <ErrorAlert error={activity.error} testId="report-activity-error" />
      {loading && ready && <Loading label="Формирование отчёта…" testId="report-loading" />}

      {summary.data && ready && (
        <>
          <Typography variant="h2" component="h2" sx={{ mb: 1.5 }}>
            Ассистент за период {formatDate(from)} — {formatDate(to)}
          </Typography>
          <Box sx={{ display: 'flex', gap: 2, mb: 3, flexWrap: 'wrap' }}>
            <Metric label="Вопросов задано" value={num.format(a?.questions ?? 0)} testId="metric-questions" />
            <Metric label="Ответов со ссылками" value={num.format(a?.answers ?? 0)} testId="metric-answers" />
            <Metric label="Отказов" value={num.format(a?.refusals ?? 0)} testId="metric-refusals" />
            <Metric
              label="Доля отказов"
              value={a?.refusalPercent === null || a?.refusalPercent === undefined ? '—' : `${pct.format(a.refusalPercent)} %`}
              testId="metric-refusal-percent"
              note={a?.refusalPercent === null || a?.refusalPercent === undefined ? 'Вопросов за период не было' : 'Отказы среди всех вопросов'}
            />
          </Box>

          <Typography variant="h2" component="h2" sx={{ mb: 1.5 }}>
            Версии по статусам
          </Typography>
          <Paper variant="outlined" sx={{ mb: 3, maxWidth: 560 }}>
            <TableContainer>
              <Table aria-label="Версии по статусам" data-testid="report-versions-table">
                <TableHead>
                  <TableRow>
                    <TableCell>Статус</TableCell>
                    <TableCell align="right">Версий</TableCell>
                    <TableCell align="right">Документов</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {STATUS_ORDER.map((s) => {
                    const v = summary.data?.versions.find((x) => x.status === s);
                    return (
                      <TableRow key={s} data-testid={`report-status-${s.toLowerCase()}`}>
                        <TableCell>
                          <StatusChip status={s} />
                        </TableCell>
                        <TableCell align="right">{num.format(v?.versions ?? 0)}</TableCell>
                        <TableCell align="right">{num.format(v?.documents ?? 0)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: -2, mb: 3 }}>
            Число версий и документов указано на момент формирования отчёта.
          </Typography>
        </>
      )}

      {activity.data && ready && (
        <>
          <Typography variant="h2" component="h2" sx={{ mb: 1.5 }}>
            Активность по пространствам и авторам
          </Typography>
          <Paper variant="outlined">
            <TableContainer>
              <Table aria-label="Активность" data-testid="report-activity-table">
                <TableHead>
                  <TableRow>
                    <TableCell>Пространство</TableCell>
                    <TableCell>Автор</TableCell>
                    <TableCell align="right">Версий сохранено</TableCell>
                    <TableCell align="right">Версий опубликовано</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r, i) => (
                    <TableRow key={i} hover data-testid={`report-activity-row-${i}`}>
                      <TableCell>{r.workspace}</TableCell>
                      <TableCell>{r.author}</TableCell>
                      <TableCell align="right">{num.format(r.versionsSaved)}</TableCell>
                      <TableCell align="right">{num.format(r.versionsPublished)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                {rows.length > 0 && (
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={2} sx={{ fontWeight: 600, fontSize: 14, color: 'text.primary' }}>
                        Итого
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600, fontSize: 14, color: 'text.primary' }} data-testid="report-total-saved">
                        {num.format(totals.saved)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600, fontSize: 14, color: 'text.primary' }} data-testid="report-total-published">
                        {num.format(totals.published)}
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                )}
              </Table>
            </TableContainer>
            {rows.length === 0 && <EmptyState testId="report-activity-empty">За выбранный период активности не было.</EmptyState>}
          </Paper>
        </>
      )}
    </PageLayout>
  );
}
