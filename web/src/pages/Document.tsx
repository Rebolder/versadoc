import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  IconButton,
  Link,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import CheckOutlined from '@mui/icons-material/CheckOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import CompareArrows from '@mui/icons-material/CompareArrows';
import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import NoteAdd from '@mui/icons-material/NoteAdd';
import Download from '@mui/icons-material/Download';
import ArrowBack from '@mui/icons-material/ArrowBack';
import { Link as RouterLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import { del, downloadFile, get, post, put } from '../api/client';
import type { DocumentCard, VersionFull, VersionSaved, VersionSummary } from '../api/types';
import { useAuth } from '../auth';
import { ConfirmDialog, ErrorAlert, Loading, StatusChip } from '../components/common';
import { MarkdownContent } from '../components/MarkdownContent';
import { PageLayout, SideTitle } from '../components/PageLayout';
import { formatDate, formatDateTime } from '../util/format';
import { useLoad } from '../util/useLoad';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box sx={{ mb: 1.5 }}>
      <Typography variant="caption" color="text.secondary" component="div">
        {label}
      </Typography>
      <Typography component="div" sx={{ overflowWrap: 'anywhere' }}>
        {children}
      </Typography>
    </Box>
  );
}

export function DocumentPage() {
  const { id } = useParams();
  const docId = Number(id);
  const { user, hasRole } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const initialNotice = (location.state as { notice?: string } | null)?.notice ?? null;
  const [notice, setNotice] = useState<string | null>(initialNotice);

  const card = useLoad(() => get<DocumentCard>(`/documents/${docId}`), [docId]);
  const versions = useLoad(() => get<VersionSummary[]>(`/documents/${docId}/versions`), [docId]);

  const [selected, setSelected] = useState<number[]>([]);
  const [viewId, setViewId] = useState<number | null>(null);
  const [publishTarget, setPublishTarget] = useState<VersionSummary | null>(null);
  const [revertTarget, setRevertTarget] = useState<VersionSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VersionSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [downloadError, setDownloadError] = useState<unknown>(null);

  const list = versions.data ?? [];
  const effectiveViewId = viewId ?? card.data?.current?.versionId ?? list[0]?.versionId ?? null;
  const viewed = useLoad(
    () => (effectiveViewId ? get<VersionFull>(`/versions/${effectiveViewId}`) : Promise.resolve(undefined)),
    [effectiveViewId],
  );

  const c = card.data;
  const canAuthor = c ? hasRole(c.workspaceId, 'AUTHOR') : false;
  const workspaceName = c ? (user?.memberships.find((m) => m.workspaceId === c.workspaceId)?.workspace ?? `№ ${c.workspaceId}`) : '';

  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<unknown>(null);
  const timer = useRef<number | null>(null);
  const textRef = useRef('');
  const draftVersionIds = useRef(new Map<number, number>());
  const lastSavedTexts = useRef(new Map<number, string>());
  const savingDocuments = useRef(new Set<number>());
  const queuedTexts = useRef(new Map<number, string>());

  async function saveDraft(targetDocumentId: number, text: string): Promise<void> {
    if (savingDocuments.current.has(targetDocumentId)) {
      queuedTexts.current.set(targetDocumentId, text);
      return;
    }
    if (!text.trim() || lastSavedTexts.current.get(targetDocumentId) === text) return;
    savingDocuments.current.add(targetDocumentId);
    setSaveState('saving');
    setSaveError(null);
    try {
      const existingDraftId = draftVersionIds.current.get(targetDocumentId);
      let savedVersion: VersionSummary;
      if (existingDraftId) {
        savedVersion = await put<VersionSummary>(`/versions/${existingDraftId}`, { text });
      } else {
        const saved = await post<VersionSaved>(`/documents/${targetDocumentId}/versions`, {
          kind: 'MINOR',
          text,
          changeNote: 'Автосохранение черновика',
        });
        savedVersion = saved.version;
      }
      draftVersionIds.current.set(targetDocumentId, savedVersion.versionId);
      lastSavedTexts.current.set(targetDocumentId, text);
      setSaveState('saved');
      versions.reload();
    } catch (error) {
      setSaveState('error');
      setSaveError(error);
    } finally {
      savingDocuments.current.delete(targetDocumentId);
      const queued = queuedTexts.current.get(targetDocumentId);
      queuedTexts.current.delete(targetDocumentId);
      if (queued != null && queued !== lastSavedTexts.current.get(targetDocumentId)) {
        void saveDraft(targetDocumentId, queued);
      }
    }
  }

  function flushSave() {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
      if (docId) void saveDraft(docId, textRef.current);
    }
  }

  function changeText(value: string) {
    setDraftText(value);
    textRef.current = value;
    setSaveState('pending');
    setSaveError(null);
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void saveDraft(docId, textRef.current);
    }, 1000);
  }

  function startEditing() {
    if (!viewed.data || !canAuthor) return;
    textRef.current = viewed.data.text;
    setDraftText(viewed.data.text);
    if (viewed.data.status === 'DRAFT') draftVersionIds.current.set(docId, viewed.data.versionId);
    setEditing(true);
    setSaveState('idle');
    setSaveError(null);
  }

  useEffect(() => {
    if (!viewed.data || viewed.loading || !viewed.data || viewed.data.versionId !== effectiveViewId) return;
    if (editing) return;
    setDraftText(viewed.data.text);
    textRef.current = viewed.data.text;
    lastSavedTexts.current.set(docId, viewed.data.text);
    if (viewed.data.status === 'DRAFT') draftVersionIds.current.set(docId, viewed.data.versionId);
    setSaveState('idle');
    setSaveError(null);
  }, [docId, editing, effectiveViewId, viewed.data, viewed.loading]);

  useEffect(() => () => {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
      if (docId) void saveDraft(docId, textRef.current);
    }
  }, []);

  function toggle(vid: number) {
    setSelected((s) => (s.includes(vid) ? s.filter((x) => x !== vid) : s.length >= 2 ? s : [...s, vid]));
  }

  function compare() {
    if (selected.length !== 2) return;
    // список идёт от новых к старым: больший индекс = более старая версия
    const [a, b] = [...selected].sort((x, y) => list.findIndex((v) => v.versionId === y) - list.findIndex((v) => v.versionId === x));
    navigate(`/documents/${docId}/compare/${a}/${b}`);
  }

  async function doPublish() {
    if (!publishTarget) return;
    setBusy(true);
    setActionError(null);
    try {
      const v = await post<VersionSummary>(`/versions/${publishTarget.versionId}/publish`);
      setPublishTarget(null);
      setNotice(`Версия ${v.number} опубликована и стала актуальной.`);
      setViewId(v.versionId);
      card.reload();
      versions.reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  }

  async function doDeleteDraft() {
    if (!deleteTarget) return;
    setBusy(true);
    setActionError(null);
    try {
      await del(`/versions/${deleteTarget.versionId}`);
      const removedId = deleteTarget.versionId;
      setDeleteTarget(null);
      setSelected((items) => items.filter((versionId) => versionId !== removedId));
      setViewId(c?.current?.versionId ?? list.find((v) => v.versionId !== removedId)?.versionId ?? null);
      setNotice(`Черновик ${deleteTarget.number} удалён.`);
      versions.reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  }

  async function doRevert() {
    if (!revertTarget) return;
    setBusy(true);
    setActionError(null);
    try {
      const restored = await post<VersionSummary>(`/versions/${revertTarget.versionId}/revert`);
      setRevertTarget(null);
      setNotice(`Опубликована версия ${restored.number} с текстом версии ${revertTarget.number}. Предыдущая опубликованная версия сохранена в истории.`);
      setViewId(restored.versionId);
      card.reload();
      versions.reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    if (!viewed.data) return;
    setDownloadError(null);
    try {
      await downloadFile(`/versions/${viewed.data.versionId}/file`, `${c?.title ?? 'document'}-${viewed.data.number}`);
    } catch (e) {
      setDownloadError(e);
    }
  }

  const sidebar = (
    <Box>
      <SideTitle>Сведения</SideTitle>
      {c && (
        <>
          <Field label="Тип документа">{c.type}</Field>
          <Field label="Рабочее пространство">{workspaceName}</Field>
          <Field label="Владелец">{c.owner}</Field>
          <Field label="Создан">{formatDate(c.createdAt)}</Field>
          <Field label="Актуальная версия">
            {c.current ? (
              <>
                {c.current.number} <StatusChip status={c.current.status} />
                <Typography variant="body2" color="text.secondary">
                  опубликована {formatDate(c.current.publishedAt)}
                </Typography>
              </>
            ) : (
              <Typography component="span" color="text.secondary">
                Опубликованных версий нет
              </Typography>
            )}
          </Field>
        </>
      )}
      <SideTitle>Разделы страницы</SideTitle>
      <Box component="nav" aria-label="Разделы страницы" sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 0.5 }}>
        <Link href="#" onClick={(e) => { e.preventDefault(); document.getElementById('history')?.scrollIntoView({ behavior: 'smooth' }); }}>
          История версий
        </Link>
        <Link href="#" onClick={(e) => { e.preventDefault(); document.getElementById('text')?.scrollIntoView({ behavior: 'smooth' }); }}>
          Текст версии
        </Link>
      </Box>
    </Box>
  );

  return (
    <PageLayout
      sidebar={sidebar}
      sidebarLabel="Сведения о документе"
      title={
        <Typography variant="h1" component="h1" data-testid="doc-title">
          {c?.title ?? 'Документ'}
        </Typography>
      }
      actions={
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button component={RouterLink} to="/catalog" startIcon={<ArrowBack />} data-testid="back-to-catalog">
            К каталогу
          </Button>
          {canAuthor && (
            <>
              {editing ? (
                <Button variant="contained" startIcon={<CheckOutlined />} onClick={() => { flushSave(); setEditing(false); }} data-testid="document-edit-done">
                  Готово
                </Button>
              ) : (
                <Button variant="outlined" startIcon={<EditOutlined />} onClick={startEditing} data-testid="edit-document-btn">
                  Редактировать документ
                </Button>
              )}
              <Button variant="contained" startIcon={<NoteAdd />} component={RouterLink} to={`/documents/${docId}/new-version`} data-testid="new-version-btn">
                Новая версия
              </Button>
            </>
          )}
        </Box>
      }
    >
      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)} sx={{ mb: 2 }} data-testid="doc-notice">
          {notice}
        </Alert>
      )}
      <ErrorAlert error={card.error} testId="doc-error" />
      <ErrorAlert error={versions.error} testId="versions-error" />
      {card.loading && !c && <Loading label="Загрузка документа…" />}

      <Paper variant="outlined" sx={{ mb: 3 }} id="history" component="section" aria-labelledby="history-h">
        <Box sx={{ display: 'flex', alignItems: 'center', px: 2, py: 1.25, gap: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="h2" component="h2" id="history-h">
              История версий
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Чтобы увидеть различия, отметьте флажками две версии и нажмите «Сравнить».
            </Typography>
          </Box>
          <Typography variant="body2" color="text.secondary" aria-live="polite">
            Выбрано для сравнения: {selected.length} из 2
          </Typography>
          <Tooltip title={selected.length === 2 ? '' : 'Отметьте две версии в списке'}>
            <span>
              <Button variant="outlined" startIcon={<CompareArrows />} disabled={selected.length !== 2} onClick={compare} data-testid="compare-btn">
                Сравнить
              </Button>
            </span>
          </Tooltip>
        </Box>
        <ErrorAlert error={actionError && !publishTarget && !revertTarget && !deleteTarget ? actionError : null} testId="action-error" />
        <TableContainer>
          <Table aria-label="История версий" data-testid="versions-table">
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox" sx={{ pl: 1 }}>
                  <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Выбор для сравнения</span>
                </TableCell>
                <TableCell>Версия</TableCell>
                <TableCell>Статус</TableCell>
                <TableCell>Автор</TableCell>
                <TableCell>Дата создания</TableCell>
                <TableCell>Примечание</TableCell>
                <TableCell align="right">Действия</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.map((v) => {
                const isSel = selected.includes(v.versionId);
                const isViewed = v.versionId === effectiveViewId;
                return (
                  <TableRow key={v.versionId} hover selected={isViewed} data-testid={`version-row-${v.versionId}`}>
                    <TableCell padding="checkbox" sx={{ pl: 1 }}>
                      <Checkbox
                        size="small"
                        checked={isSel}
                        disabled={!isSel && selected.length >= 2}
                        onChange={() => toggle(v.versionId)}
                        slotProps={{ input: { 'aria-label': `Выбрать версию ${v.number} для сравнения`, 'data-testid': `version-select-${v.versionId}` } as React.InputHTMLAttributes<HTMLInputElement> }}
                      />
                    </TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>{v.number}</TableCell>
                    <TableCell>
                      <StatusChip status={v.status} testId={`version-status-${v.versionId}`} />
                    </TableCell>
                    <TableCell>{v.author}</TableCell>
                    <TableCell>{formatDateTime(v.createdAt)}</TableCell>
                    <TableCell sx={{ maxWidth: 260, overflowWrap: 'anywhere' }}>{v.changeNote || '—'}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Button size="small" onClick={() => setViewId(v.versionId)} aria-pressed={isViewed} data-testid={`view-btn-${v.versionId}`} aria-label={`Просмотреть текст версии ${v.number}`}>
                        Просмотр
                      </Button>
                      {canAuthor && v.status === 'DRAFT' && (
                        <>
                          <Button size="small" variant="contained" onClick={() => { setActionError(null); setPublishTarget(v); }} data-testid={`publish-btn-${v.versionId}`} aria-label={`Опубликовать версию ${v.number}`} sx={{ ml: 0.5 }}>
                            Опубликовать
                          </Button>
                          <Tooltip title={`Удалить черновик ${v.number}`}>
                            <IconButton size="small" color="error" onClick={() => { setActionError(null); setDeleteTarget(v); }} data-testid={`delete-draft-btn-${v.versionId}`} aria-label={`Удалить черновик ${v.number}`} sx={{ ml: 0.25 }}>
                              <DeleteOutlined fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </>
                      )}
                      {canAuthor && v.status === 'REPLACED' && (
                        <Button size="small" variant="outlined" onClick={() => { setActionError(null); setRevertTarget(v); }} data-testid={`revert-btn-${v.versionId}`} aria-label={`Сделать версию ${v.number} актуальной`} sx={{ ml: 0.5 }}>
                          Сделать актуальной
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
        {versions.loading && <Loading label="Загрузка истории версий…" />}
      </Paper>

      <Paper variant="outlined" id="text" component="section" aria-labelledby="text-h">
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 2, py: 1.25, borderBottom: '1px solid', borderColor: 'divider', flexWrap: 'wrap' }}>
          <Typography variant="h2" component="h2" id="text-h">
            Текст версии {viewed.data?.number ?? ''}
          </Typography>
          {viewed.data && <StatusChip status={viewed.data.status} />}
          <Box sx={{ flex: 1 }} />
          {viewed.data?.hasSourceFile && (
            <Link component="button" type="button" onClick={download} data-testid="download-source-link" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
              <Download fontSize="small" aria-hidden /> Скачать исходный файл
            </Link>
          )}
        </Box>
        <Box sx={{ p: 2 }}>
          <ErrorAlert error={downloadError} testId="download-error" />
          <ErrorAlert error={viewed.error} testId="view-error" />
          {viewed.loading && <Loading label="Загрузка текста версии…" />}
          {viewed.data && !viewed.loading && (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                Автор: {viewed.data.author} · создана {formatDateTime(viewed.data.createdAt)}
                {viewed.data.publishedAt ? ` · опубликована ${formatDateTime(viewed.data.publishedAt)}` : ''}
                {viewed.data.replacedAt ? ` · заменена ${formatDateTime(viewed.data.replacedAt)}` : ''}
              </Typography>
              {editing ? (
                <>
                  <TextField
                    fullWidth
                    multiline
                    minRows={18}
                    maxRows={50}
                    value={draftText}
                    onChange={(event) => changeText(event.target.value)}
                    aria-label="Текст документа"
                    data-testid="document-editor-input"
                    sx={{ mt: 1 }}
                    helperText="Черновик новой версии сохранится автоматически после паузы при вводе."
                  />
                  <Typography variant="caption" role="status" data-testid="draft-save-status" sx={{ color: saveState === 'error' ? 'error.main' : 'text.secondary' }}>
                    {saveState === 'pending' ? 'Изменения будут сохранены автоматически' :
                      saveState === 'saving' ? 'Сохраняю черновик…' :
                        saveState === 'saved' ? 'Черновик сохранён' :
                          saveState === 'error' ? 'Не удалось сохранить черновик' : ''}
                  </Typography>
                  {saveError && <ErrorAlert error={saveError} testId="draft-save-error" />}
                </>
              ) : (
                <MarkdownContent text={viewed.data.text} testId="version-text-view" />
              )}
              <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block', overflowWrap: 'anywhere' }}>
                Контрольная сумма SHA-256: {viewed.data.contentHash}
              </Typography>
            </>
          )}
          {!viewed.loading && !viewed.data && !viewed.error && <Typography color="text.secondary">Выберите версию для просмотра.</Typography>}
        </Box>
      </Paper>

      <ConfirmDialog
        open={!!publishTarget}
        title="Опубликовать версию?"
        confirmLabel="Опубликовать"
        confirmTestId="confirm-publish"
        busy={busy}
        error={actionError}
        onConfirm={doPublish}
        onCancel={() => { setPublishTarget(null); setActionError(null); }}
      >
        {publishTarget && <PublishText target={publishTarget} current={c?.current ?? null} />}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!revertTarget}
        title="Вернуть эту версию?"
        confirmLabel="Сделать актуальной"
        confirmTestId="confirm-revert"
        busy={busy}
        error={actionError}
        onConfirm={doRevert}
        onCancel={() => { setRevertTarget(null); setActionError(null); }}
      >
        {revertTarget && (
          <Typography>
            Текст версии {revertTarget.number} станет актуальным: система создаст и опубликует новую версию либо использует подходящий черновик. Текущая опубликованная версия останется в истории со статусом «Заменена»; исходная версия не изменится.
          </Typography>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Удалить черновик?"
        confirmLabel="Удалить"
        confirmTestId="confirm-delete-draft"
        busy={busy}
        error={actionError}
        onConfirm={doDeleteDraft}
        onCancel={() => { setDeleteTarget(null); setActionError(null); }}
        color="error"
      >
        {deleteTarget && (
          <Typography>
            Черновик {deleteTarget.number} будет удалён без возможности восстановления. Опубликованные и заменённые версии удалить нельзя.
          </Typography>
        )}
      </ConfirmDialog>
    </PageLayout>
  );
}

export function PublishText({ target, current }: { target: { number: string }; current: VersionSummary | null }) {
  return (
    <Box data-testid="publish-confirm-text">
      <Typography sx={{ mb: 1 }}>
        Версия <b>{target.number}</b> станет актуальной опубликованной версией документа.
      </Typography>
      {current ? (
        <Typography>
          Заменяется версия <b>{current.number}</b> (сейчас «Опубликована»): она получит статус «Заменена» и останется в истории версий.
        </Typography>
      ) : (
        <Typography>Опубликованных версий пока нет, поэтому заменять нечего.</Typography>
      )}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        Опубликованная версия сразу становится доступной читателям и ассистенту.
      </Typography>
    </Box>
  );
}
