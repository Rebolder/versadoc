import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormLabel,
  Paper,
  Radio,
  RadioGroup,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import ArrowBack from '@mui/icons-material/ArrowBack';
import AutoFixHigh from '@mui/icons-material/AutoFixHigh';
import SaveOutlined from '@mui/icons-material/SaveOutlined';
import Publish from '@mui/icons-material/Publish';
import Summarize from '@mui/icons-material/Summarize';
import UploadFile from '@mui/icons-material/UploadFile';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import { ApiError, api, get, post } from '../api/client';
import type { ChangeKind, ChangeSummary, DocumentCard, DraftResponse, VersionFull, VersionSaved, VersionSummary } from '../api/types';
import { useAuth } from '../auth';
import { BusyBar, ErrorAlert, Loading, StatusChip, visuallyHidden, ConfirmDialog, htmlInput } from '../components/common';
import { SectionChangesList } from '../components/Diff';
import { MarkdownContent } from '../components/MarkdownContent';
import { PageLayout, SideTitle } from '../components/PageLayout';
import { CitedText, SourcesList } from '../components/Sources';
import { MONO_STACK } from '../theme';
import { nextNumber } from '../util/format';
import { useLoad } from '../util/useLoad';
import { PublishText } from './Document';

const MARKER = '[Сгенерировано ассистентом — требует проверки человеком]';

export function NewVersionPage() {
  const { id } = useParams();
  const docId = Number(id);
  const navigate = useNavigate();
  const { hasRole } = useAuth();

  const card = useLoad(() => get<DocumentCard>(`/documents/${docId}`), [docId]);
  const versions = useLoad(() => get<VersionSummary[]>(`/documents/${docId}/versions`), [docId]);

  const [kind, setKind] = useState<ChangeKind>('MINOR');
  const [mode, setMode] = useState<'text' | 'file'>('text');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saved, setSaved] = useState<VersionSaved | null>(null);
  const [summary, setSummary] = useState<ChangeSummary | null>(null);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryError, setSummaryError] = useState<unknown>(null);
  const [draftOpen, setDraftOpen] = useState(false);
  const [inserted, setInserted] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishError, setPublishError] = useState<unknown>(null);
  const prefilled = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Предзаполнение полем текста последней версии (основа для правок).
  const latest = versions.data?.[0];
  useEffect(() => {
    if (!latest || prefilled.current) return;
    prefilled.current = true;
    get<VersionFull>(`/versions/${latest.versionId}`)
      .then((v) => setText((t) => (t === '' ? v.text : t)))
      .catch(() => undefined);
  }, [latest]);

  const c = card.data;
  const allowed = c ? hasRole(c.workspaceId, 'AUTHOR') : true;
  const canSave = !saving && (mode === 'text' ? text.trim() !== '' : file !== null);

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setSaveError(null);
    try {
      let res: VersionSaved;
      if (mode === 'file' && file) {
        const fd = new FormData();
        fd.append('kind', kind);
        if (note.trim()) fd.append('changeNote', note.trim());
        fd.append('file', file);
        res = await api<VersionSaved>('POST', `/documents/${docId}/versions`, { form: fd });
      } else {
        res = await post<VersionSaved>(`/documents/${docId}/versions`, { kind, text, changeNote: note.trim() || undefined });
      }
      setSaved(res);
      setSummary(null);
      setSummaryError(null);
      setInserted(false);
      versions.reload();
    } catch (e) {
      setSaveError(e);
    } finally {
      setSaving(false);
    }
  }

  async function makeSummary() {
    if (!saved) return;
    setSummaryBusy(true);
    setSummaryError(null);
    try {
      setSummary(await post<ChangeSummary>(`/versions/${saved.version.versionId}/summary`));
    } catch (e) {
      setSummaryError(e);
    } finally {
      setSummaryBusy(false);
    }
  }

  async function publish() {
    if (!saved) return;
    setPublishBusy(true);
    setPublishError(null);
    try {
      const v = await post<VersionSummary>(`/versions/${saved.version.versionId}/publish`);
      navigate(`/documents/${docId}`, { state: { notice: `Версия ${v.number} опубликована и стала актуальной.` } });
    } catch (e) {
      setPublishError(e);
      setPublishBusy(false);
    }
  }

  const conflict = saveError instanceof ApiError && saveError.status === 409;

  const sidebar = (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box>
        <SideTitle>Параметры версии</SideTitle>
        <FormControl>
          <FormLabel id="kind-label" sx={{ fontWeight: 600, color: 'text.primary', mb: 0.5 }}>
            Вид изменения
          </FormLabel>
          <RadioGroup aria-labelledby="kind-label" value={kind} onChange={(e) => setKind(e.target.value as ChangeKind)}>
            <FormControlLabel
              value="MAJOR"
              control={<Radio size="small" slotProps={{ input: htmlInput('version-kind-major') }} />}
              label={
                <span>
                  Существенное
                  <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
                    изменится смысл или требования; номер {nextNumber(latest?.number, 'MAJOR')}
                  </Typography>
                </span>
              }
              sx={{ alignItems: 'flex-start', mb: 1 }}
            />
            <FormControlLabel
              value="MINOR"
              control={<Radio size="small" slotProps={{ input: htmlInput('version-kind-minor') }} />}
              label={
                <span>
                  Небольшое
                  <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
                    уточнения, правки формулировок; номер {nextNumber(latest?.number, 'MINOR')}
                  </Typography>
                </span>
              }
              sx={{ alignItems: 'flex-start' }}
            />
          </RadioGroup>
        </FormControl>
      </Box>
      <TextField
        label="Примечание к изменению"
        multiline
        minRows={3}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        slotProps={{ htmlInput: htmlInput('version-note', { maxLength: 500 }) }}
        helperText={`Что и почему изменено. ${note.length} / 500`}
      />
    </Box>
  );

  return (
    <PageLayout
      sidebar={sidebar}
      sidebarLabel="Параметры новой версии"
      title={
        <Box>
          <Typography variant="h1" component="h1">
            Новая версия
          </Typography>
          <Typography color="text.secondary" data-testid="doc-title">
            {c?.title}
          </Typography>
        </Box>
      }
      actions={(
        <Button component={RouterLink} to={`/documents/${docId}`} startIcon={<ArrowBack />} data-testid="back-to-document">
          К документу
        </Button>
      )}
    >
      <ErrorAlert error={card.error} testId="doc-error" />
      {card.loading && !c && <Loading label="Загрузка документа…" />}
      {!allowed && (
        <Alert severity="warning" data-testid="no-author-role">
          Создавать версии этого документа может только автор рабочего пространства.
        </Alert>
      )}
      {allowed && (
        <>
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5, gap: 2, flexWrap: 'wrap' }}>
              <Typography variant="h2" component="h2">
                Содержимое версии
              </Typography>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={mode}
                onChange={(_, v) => v && setMode(v)}
                aria-label="Источник содержимого"
              >
                <ToggleButton value="text" data-testid="mode-text" sx={{ textTransform: 'none', px: 2 }}>
                  Ввести текст
                </ToggleButton>
                <ToggleButton value="file" data-testid="mode-file" sx={{ textTransform: 'none', px: 2 }}>
                  Загрузить файл
                </ToggleButton>
              </ToggleButtonGroup>
            </Box>

            {inserted && (
              <Alert severity="warning" sx={{ mb: 1.5 }} onClose={() => setInserted(false)} data-testid="inserted-warning">
                В текст вставлен материал, сгенерированный ассистентом. Он требует проверки человеком: сверьте его с источниками и удалите пометку перед публикацией.
              </Alert>
            )}

            {mode === 'text' ? (
              <TextField
                label="Текст версии (Markdown)"
                multiline
                minRows={14}
                maxRows={26}
                value={text}
                onChange={(e) => setText(e.target.value)}
                error={text.trim() === '' && text !== ''}
                helperText={text.trim() === '' ? 'Введите текст версии: сохранение недоступно при пустом тексте.' : `${text.length} знаков`}
                slotProps={{ htmlInput: htmlInput('version-text', { style: { fontFamily: MONO_STACK, fontSize: 13, lineHeight: 1.55 } }) }}
              />
            ) : (
              <Box>
                <Button
                  component="label"
                  variant="outlined"
                  startIcon={<UploadFile />}
                  sx={{ '&:focus-within': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}
                >
                  Выбрать файл
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".docx,.pdf,.txt,.md,text/plain,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    data-testid="version-file-input"
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                    style={visuallyHidden as React.CSSProperties}
                  />
                </Button>
                <Typography variant="body2" sx={{ mt: 1 }} data-testid="version-file-name">
                  {file ? `Выбран файл: ${file.name} (${Math.max(1, Math.round(file.size / 1024))} КБ)` : 'Файл не выбран. Допустимые форматы: DOCX, PDF, TXT, MD.'}
                </Typography>
                {file && (
                  <Button size="small" onClick={() => { setFile(null); if (fileRef.current) fileRef.current.value = ''; }} sx={{ mt: 0.5 }}>
                    Убрать файл
                  </Button>
                )}
              </Box>
            )}

            {conflict && (
              <Alert severity="warning" sx={{ mt: 2 }} role="alert" data-testid="save-conflict">
                Содержимое не изменилось: измените текст или отмените сохранение.
              </Alert>
            )}
            {saveError != null && !conflict && <Box sx={{ mt: 2 }}><ErrorAlert error={saveError} testId="save-error" /></Box>}
            {saving && <BusyBar label="Сохранение версии…" testId="saving" />}

            <Box sx={{ display: 'flex', gap: 1, mt: 2, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button variant="contained" startIcon={<SaveOutlined />} disabled={!canSave} onClick={save} data-testid="save-version-btn">
                Сохранить
              </Button>
              <Button variant="outlined" startIcon={<AutoFixHigh />} onClick={() => setDraftOpen(true)} data-testid="draft-btn" disabled={!c}>
                Сгенерировать черновик
              </Button>
            </Box>
          </Paper>

          {saved && (
            <Paper variant="outlined" sx={{ p: 2 }} data-testid="saved-panel" component="section" aria-labelledby="saved-h">
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5, flexWrap: 'wrap' }}>
                <Typography variant="h2" component="h2" id="saved-h" data-testid="saved-title">
                  Версия {saved.version.number} сохранена
                </Typography>
                <StatusChip status={saved.version.status} testId="saved-status" />
              </Box>
              <Typography variant="h5" component="h3" sx={{ mb: 1 }}>
                Список изменений по разделам
              </Typography>
              <SectionChangesList changes={saved.changes} />

              <Box sx={{ display: 'flex', gap: 1, mt: 2, flexWrap: 'wrap' }}>
                <Button variant="outlined" startIcon={<Summarize />} onClick={makeSummary} disabled={summaryBusy} data-testid="summary-btn">
                  Сформировать сводку
                </Button>
                <Button
                  variant="contained"
                  startIcon={<Publish />}
                  onClick={() => { setPublishError(null); setPublishOpen(true); }}
                  data-testid={`publish-btn-${saved.version.versionId}`}
                >
                  Опубликовать
                </Button>
              </Box>
              {summaryBusy && <BusyBar label="Формирование сводки…" testId="summary-busy" />}
              {summaryError != null && (
                <Box sx={{ mt: 1.5 }}>
                  {summaryError instanceof ApiError && summaryError.status === 503 ? (
                    <Alert severity="warning" role="alert" data-testid="summary-unavailable">
                      <AlertTitle>Сводка недоступна</AlertTitle>
                      Языковая модель сейчас недоступна. Версия сохранена и не изменилась; повторите попытку позже.
                    </Alert>
                  ) : (
                    <ErrorAlert error={summaryError} testId="summary-error" />
                  )}
                </Box>
              )}
              {summary && (
                <Alert severity="info" icon={false} sx={{ mt: 1.5 }} data-testid="summary-text">
                  <AlertTitle>Сводка изменений</AlertTitle>
                  <MarkdownContent text={summary.summary} />
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
                    Сводка сформирована языковой моделью, носит справочный характер и сохранена в версии.
                  </Typography>
                </Alert>
              )}
            </Paper>
          )}
        </>
      )}

      {draftOpen && c && (
        <DraftDialog
          workspaceId={c.workspaceId}
          documentId={docId}
          onClose={() => setDraftOpen(false)}
          onInsert={(t) => {
            setMode('text');
            setText((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n\n${MARKER}\n${t}\n` : `${MARKER}\n${t}\n`));
            setInserted(true);
            setDraftOpen(false);
          }}
        />
      )}

      <ConfirmDialog
        open={publishOpen}
        title="Опубликовать версию?"
        confirmLabel="Опубликовать"
        confirmTestId="confirm-publish"
        busy={publishBusy}
        error={publishError}
        onConfirm={publish}
        onCancel={() => setPublishOpen(false)}
      >
        {saved && <PublishText target={saved.version} current={c?.current ?? null} />}
      </ConfirmDialog>
    </PageLayout>
  );
}

function DraftDialog({
  workspaceId,
  documentId,
  onClose,
  onInsert,
}: {
  workspaceId: number;
  documentId: number;
  onClose: () => void;
  onInsert: (text: string) => void;
}) {
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [res, setRes] = useState<DraftResponse | null>(null);
  const [active, setActive] = useState<number | null>(null);

  async function run() {
    if (!instruction.trim() || busy) return;
    setBusy(true);
    setError(null);
    setRes(null);
    try {
      setRes(await post<DraftResponse>('/assistant/drafts', { workspaceId, documentId, instruction: instruction.trim() }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const cits = res?.citations ?? [];
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="draft-title">
      <DialogTitle id="draft-title">Сгенерировать черновик</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Ассистент подготовит текст на основе опубликованных документов рабочего пространства. Результат не сохраняется как версия: вы сами решаете, что вставить в редактор.
        </Typography>
        <TextField
          label="Что должен содержать черновик"
          multiline
          minRows={3}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          slotProps={{ htmlInput: htmlInput('draft-instruction', { maxLength: 2000 }) }}
          helperText={`${instruction.length} / 2000`}
          autoFocus
        />
        {busy && <BusyBar label="Поиск источников и подготовка черновика…" testId="draft-busy" />}
        {error != null && (
          <Box sx={{ mt: 1.5 }}>
            <ErrorAlert error={error} testId="draft-error" />
          </Box>
        )}
        {res && (
          <Box sx={{ mt: 2 }} data-testid="draft-result">
            <Alert severity="warning" sx={{ mb: 1.5 }}>
              Сгенерированный текст требует проверки человеком. Сверьте его с источниками перед сохранением.
            </Alert>
            {res.status === 'REFUSAL' && (
              <Alert severity="info" data-testid="draft-refusal">
                {res.text || 'Данных для ответа недостаточно'}
              </Alert>
            )}
            {res.status === 'FRAGMENTS_ONLY' && (
              <Alert severity="info" sx={{ mb: 1.5 }} data-testid="draft-fragments-note">
                Связный текст сформировать не удалось, но найдены релевантные фрагменты документов. Их можно использовать вручную.
              </Alert>
            )}
            {res.status === 'ANSWER' && (
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 1.5, bgcolor: 'background.paper' }} data-testid="draft-text">
                <CitedText text={res.text} citations={cits} onCite={(n) => setActive((a) => (a === n ? null : n))} idPrefix="draft-" />
              </Box>
            )}
            {cits.length > 0 && (
              <Box sx={{ mt: 1.5 }}>
                <Typography variant="h5" component="h3" sx={{ mb: 0.75 }}>
                  Источники
                </Typography>
                <SourcesList citations={cits} active={active} onToggle={(n) => setActive((a) => (a === n ? null : n))} idPrefix="draft-" alwaysExpanded={res.status === 'FRAGMENTS_ONLY'} />
              </Box>
            )}
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} data-testid="draft-close">
          Закрыть
        </Button>
        <Button variant="outlined" onClick={run} disabled={!instruction.trim() || busy} data-testid="draft-run">
          Сформировать
        </Button>
        <Button variant="contained" onClick={() => res && onInsert(res.text)} disabled={!res || res.status !== 'ANSWER' || !res.text.trim()} data-testid="draft-insert-btn">
          Вставить в редактор
        </Button>
      </DialogActions>
    </Dialog>
  );
}

