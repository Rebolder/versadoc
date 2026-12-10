import { useMemo, useState } from 'react';
import { Alert, Box, Button, FormControlLabel, Link, Paper, Switch, Typography } from '@mui/material';
import ArrowBack from '@mui/icons-material/ArrowBack';
import { Link as RouterLink, useParams } from 'react-router-dom';
import { get } from '../api/client';
import type { SectionChange, VersionFull } from '../api/types';
import { ErrorAlert, Loading, StatusChip, visuallyHidden } from '../components/common';
import { ADDED_STYLE, ChangeChip, DiffLines, REMOVED_STYLE, splitLines } from '../components/Diff';
import { PageLayout, SideTitle } from '../components/PageLayout';
import { MONO_STACK } from '../theme';
import { formatDateTime } from '../util/format';
import { useLoad } from '../util/useLoad';

function VersionHead({ v, role, testId }: { v: VersionFull; role: string; testId: string }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.5, flex: 1, minWidth: 0 }} data-testid={testId}>
      <Typography variant="caption" color="text.secondary">
        {role}
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Typography variant="h3" component="h2">
          Версия {v.number}
        </Typography>
        <StatusChip status={v.status} />
      </Box>
      <Typography variant="body2" color="text.secondary">
        {v.author} · {formatDateTime(v.createdAt)}
      </Typography>
      {v.changeNote && (
        <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
          {v.changeNote}
        </Typography>
      )}
    </Paper>
  );
}

function FullText({ text, marked, kind, testId }: { text: string; marked: string[]; kind: 'add' | 'del'; testId: string }) {
  const st = kind === 'add' ? ADDED_STYLE : REMOVED_STYLE;
  const lines = text.split('\n');
  const needles = marked.map((s) => s.trim()).filter(Boolean);
  return (
    <Box
      tabIndex={0}
      data-testid={testId}
      sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', fontFamily: MONO_STACK, fontSize: 13, lineHeight: 1.55 }}
    >
      {lines.map((l, i) => {
        const hit = l.trim() !== '' && needles.some((n) => l.includes(n));
        return (
          <Box
            key={i}
            data-changed={hit ? 'true' : 'false'}
            sx={{
              display: 'flex',
              gap: 1,
              px: 1,
              bgcolor: hit ? st.bg : 'transparent',
              color: hit ? st.fg : 'text.primary',
              borderLeft: `3px solid ${hit ? st.border : 'transparent'}`,
              minHeight: '1.55em',
            }}
          >
            <Box component="span" aria-hidden sx={{ width: 12, flexShrink: 0, fontWeight: 700 }}>
              {hit ? (kind === 'add' ? '+' : '−') : ''}
            </Box>
            {hit && (
              <Box component="span" sx={visuallyHidden}>
                {kind === 'add' ? 'Добавлено: ' : 'Удалено: '}
              </Box>
            )}
            <Box component="span" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {l}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

export function ComparePage() {
  const { id, fromId, toId } = useParams();
  const from = useLoad(() => get<VersionFull>(`/versions/${fromId}`), [fromId]);
  const to = useLoad(() => get<VersionFull>(`/versions/${toId}`), [toId]);
  const diff = useLoad(() => get<SectionChange[]>(`/versions/${fromId}/diff/${toId}`), [fromId, toId]);
  const [full, setFull] = useState(false);

  const changes = diff.data ?? [];
  const removedSentences = useMemo(() => changes.flatMap((c) => splitLines(c.before)), [changes]);
  const addedSentences = useMemo(() => changes.flatMap((c) => splitLines(c.after)), [changes]);
  const counts = {
    ADDED: changes.filter((c) => c.change === 'ADDED').length,
    REMOVED: changes.filter((c) => c.change === 'REMOVED').length,
    CHANGED: changes.filter((c) => c.change === 'CHANGED').length,
  };
  const loading = from.loading || to.loading || diff.loading;
  const error = from.error ?? to.error ?? diff.error;

  const sidebar = (
    <Box>
      <SideTitle>Что изменилось</SideTitle>
      {diff.data && (
        <Typography variant="body2" sx={{ mb: 1.5 }} data-testid="compare-summary">
          Изменённых разделов: <b>{changes.length}</b>
          <br />
          изменено {counts.CHANGED}, добавлено {counts.ADDED}, удалено {counts.REMOVED}
        </Typography>
      )}
      <Box component="nav" aria-label="Изменённые разделы" sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 0.75, mb: 2.5 }}>
        {changes.map((c, i) => (
          <Link
            key={i}
            href={`#section-${i}`}
            onClick={(e) => {
              e.preventDefault();
              document.getElementById(`section-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            sx={{ textAlign: 'left' }}
          >
            {c.section || '(без заголовка)'}
          </Link>
        ))}
      </Box>
      <SideTitle>Обозначения</SideTitle>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Box sx={{ bgcolor: ADDED_STYLE.bg, color: ADDED_STYLE.fg, borderLeft: `3px solid ${ADDED_STYLE.border}`, px: 1, py: 0.5, fontFamily: MONO_STACK }}>
          <b aria-hidden>+ </b>добавлено
        </Box>
        <Box sx={{ bgcolor: REMOVED_STYLE.bg, color: REMOVED_STYLE.fg, borderLeft: `3px solid ${REMOVED_STYLE.border}`, px: 1, py: 0.5, fontFamily: MONO_STACK }}>
          <b aria-hidden>− </b>
          <span style={{ textDecoration: 'line-through' }}>удалено</span>
        </Box>
      </Box>
    </Box>
  );

  return (
    <PageLayout
      sidebar={sidebar}
      sidebarLabel="Навигация по изменениям"
      title="Сравнение версий"
      actions={(
        <Button component={RouterLink} to={`/documents/${id}`} startIcon={<ArrowBack />} data-testid="back-to-document">
          К документу
        </Button>
      )}
    >
      <ErrorAlert error={error} testId="compare-error" />
      {loading && <Loading label="Сравнение версий…" />}
      {from.data && to.data && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, mb: 2 }}>
          <VersionHead v={from.data} role="Было (ранняя версия)" testId="compare-from" />
          <VersionHead v={to.data} role="Стало (поздняя версия)" testId="compare-to" />
        </Box>
      )}
      {diff.data && (
        <>
          {changes.length === 0 && (
            <Alert severity="info" data-testid="compare-empty">
              Различий между выбранными версиями по разделам не найдено.
            </Alert>
          )}
          <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {changes.map((c, i) => (
              <Paper component="li" variant="outlined" key={i} id={`section-${i}`} data-testid={`compare-section-${i}`} sx={{ scrollMarginTop: 72 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.75, bgcolor: '#2A2A2A', borderBottom: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="h4" component="h3" sx={{ flex: 1 }}>
                    {c.section || '(без заголовка)'}
                  </Typography>
                  <ChangeChip change={c.change} />
                </Box>
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 1, p: 1 }}>
                  <Box data-testid={`compare-before-${i}`} sx={{ minWidth: 0 }}>
                    {c.change === 'ADDED' ? (
                      <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>
                        В ранней версии раздела нет
                      </Typography>
                    ) : (
                      <DiffLines lines={splitLines(c.before)} kind="del" />
                    )}
                  </Box>
                  <Box data-testid={`compare-after-${i}`} sx={{ minWidth: 0 }}>
                    {c.change === 'REMOVED' ? (
                      <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>
                        В поздней версии раздел удалён
                      </Typography>
                    ) : (
                      <DiffLines lines={splitLines(c.after)} kind="add" />
                    )}
                  </Box>
                </Box>
              </Paper>
            ))}
          </Box>
        </>
      )}
      {from.data && to.data && (
        <Box sx={{ mt: 3 }}>
          <FormControlLabel
            control={<Switch checked={full} onChange={(e) => setFull(e.target.checked)} slotProps={{ input: { 'data-testid': 'compare-full-toggle' } as React.InputHTMLAttributes<HTMLInputElement> }} />}
            label="Показать полный текст обеих версий рядом"
          />
          {full && (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2, mt: 1 }} data-testid="compare-full">
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="h5" component="h3" sx={{ mb: 0.5 }}>
                  Версия {from.data.number}
                </Typography>
                <FullText text={from.data.text} marked={removedSentences} kind="del" testId="compare-full-from" />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="h5" component="h3" sx={{ mb: 0.5 }}>
                  Версия {to.data.number}
                </Typography>
                <FullText text={to.data.text} marked={addedSentences} kind="add" testId="compare-full-to" />
              </Box>
            </Box>
          )}
        </Box>
      )}
    </PageLayout>
  );
}
