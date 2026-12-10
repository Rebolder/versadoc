import { useEffect, useRef, useState } from 'react';
import { Box, Button, Paper, TextField, Typography } from '@mui/material';
import AutoFixHighOutlined from '@mui/icons-material/AutoFixHighOutlined';
import CheckOutlined from '@mui/icons-material/CheckOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import OpenInNewOutlined from '@mui/icons-material/OpenInNew';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import { get, post, put } from '../api/client';
import type { DocumentCard, VersionFull, VersionSaved, VersionSummary } from '../api/types';
import { useAuth } from '../auth';
import { ErrorAlert, Loading, StatusChip } from '../components/common';
import { MarkdownContent } from '../components/MarkdownContent';
import { VersionHistoryGraph } from '../components/VersionHistoryGraph';
import { useLoad } from '../util/useLoad';
import { formatDateTime } from '../util/format';

const colors = {
  background: '#191919',
  surface: '#222222',
  border: '#363636',
  primaryText: '#E8E6E3',
  secondaryText: '#A6A39F',
  accent: '#8AB4F8',
};

const fieldSx = {
  '& .MuiInputBase-root': { color: colors.primaryText, bgcolor: colors.surface, alignItems: 'flex-start' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: colors.border },
  '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: '#555555' },
  '& .MuiInputLabel-root': { color: colors.secondaryText },
};

const readingFont = 'Georgia, "Times New Roman", serif';

export function DocumentWorkspacePage() {
  const { hasRole } = useAuth();
  const [searchParams] = useSearchParams();
  const documentId = Number(searchParams.get('documentId')) || null;
  const [versionChoice, setVersionChoice] = useState<{ documentId: number; versionId: number } | null>(null);
  const card = useLoad(
    () => documentId ? get<DocumentCard>(`/documents/${documentId}`) : Promise.resolve(undefined),
    [documentId],
  );
  const versions = useLoad(
    () => documentId ? get<VersionSummary[]>(`/documents/${documentId}/versions`) : Promise.resolve([]),
    [documentId],
  );
  const preferredDraft = versions.data?.find((item) => item.status === 'DRAFT');
  const selectedVersionId = versionChoice?.documentId === documentId
    ? versionChoice.versionId
    : preferredDraft?.versionId ?? card.data?.current?.versionId ?? versions.data?.[0]?.versionId ?? null;
  const version = useLoad(
    () => selectedVersionId ? get<VersionFull>(`/versions/${selectedVersionId}`) : Promise.resolve(undefined),
    [selectedVersionId],
  );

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
  const saveDraftRef = useRef<(id: number, text: string) => Promise<void>>(async () => undefined);
  const activeDocumentId = useRef<number | null>(documentId);
  activeDocumentId.current = documentId;

  useEffect(() => {
    if (!documentId || version.loading || !version.data || version.data.versionId !== selectedVersionId) return;
    if (editing) return;
    setDraftText(version.data.text);
    textRef.current = version.data.text;
    lastSavedTexts.current.set(documentId, version.data.text);
    if (version.data.status === 'DRAFT') draftVersionIds.current.set(documentId, version.data.versionId);
    setSaveState('idle');
    setSaveError(null);
  }, [documentId, editing, selectedVersionId, version.data, version.loading]);

  async function saveDraft(targetDocumentId: number, text: string): Promise<void> {
    if (savingDocuments.current.has(targetDocumentId)) {
      queuedTexts.current.set(targetDocumentId, text);
      return;
    }
    if (!text.trim() || lastSavedTexts.current.get(targetDocumentId) === text) return;
    savingDocuments.current.add(targetDocumentId);
    if (activeDocumentId.current === targetDocumentId) {
      setSaveState('saving');
      setSaveError(null);
    }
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
      if (activeDocumentId.current === targetDocumentId) {
        setVersionChoice({ documentId: targetDocumentId, versionId: savedVersion.versionId });
        setSaveState('saved');
        versions.reload();
        version.reload();
      }
    } catch (error) {
      if (activeDocumentId.current === targetDocumentId) {
        setSaveState('error');
        setSaveError(error);
      }
    } finally {
      savingDocuments.current.delete(targetDocumentId);
      const queued = queuedTexts.current.get(targetDocumentId);
      queuedTexts.current.delete(targetDocumentId);
      if (queued != null && queued !== lastSavedTexts.current.get(targetDocumentId)) {
        void saveDraft(targetDocumentId, queued);
      }
    }
  }
  saveDraftRef.current = saveDraft;

  function flushSave() {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
      if (documentId) void saveDraftRef.current(documentId, textRef.current);
    }
  }

  useEffect(() => () => {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
      if (documentId) void saveDraftRef.current(documentId, textRef.current);
    }
  }, [documentId]);

  const canEdit = Boolean(card.data && hasRole(card.data.workspaceId, 'AUTHOR'));

  function startEditing() {
    if (!version.data || !canEdit) return;
    textRef.current = version.data.text;
    setDraftText(version.data.text);
    if (version.data.status === 'DRAFT' && documentId) draftVersionIds.current.set(documentId, version.data.versionId);
    setEditing(true);
    setSaveState('idle');
    setSaveError(null);
  }

  function changeText(value: string) {
    if (!documentId) return;
    setDraftText(value);
    textRef.current = value;
    setSaveState('pending');
    setSaveError(null);
    if (timer.current != null) window.clearTimeout(timer.current);
    const targetDocumentId = documentId;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void saveDraftRef.current(targetDocumentId, value);
    }, 1000);
  }

  function selectVersion(versionId: number) {
    flushSave();
    setEditing(false);
    if (documentId) setVersionChoice({ documentId, versionId });
  }

  const currentVersion = version.data?.versionId === selectedVersionId ? version.data : undefined;
  const documentTitle = card.data?.title ?? 'Документ';

  return (
    <Box
      data-testid="document-workspace"
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 340px' },
        gridTemplateAreas: { xs: '"editor" "history"', lg: '"editor history"' },
        alignContent: 'start',
        alignItems: 'start',
        gap: { xs: 1.5, lg: 2 },
        p: { xs: 1.5, md: 2.5 },
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0,
        overflowY: 'auto',
        overflowX: 'hidden',
        boxSizing: 'border-box',
        bgcolor: colors.background,
        color: colors.primaryText,
      }}
    >
      <Box component="main" aria-label="Редактор документа" data-testid="document-editor" sx={{ gridArea: 'editor', minWidth: 0, maxWidth: 920, width: '100%', mx: 'auto' }}>
        {!documentId ? (
          <Paper variant="outlined" sx={{ display: 'grid', placeItems: 'center', minHeight: 280, p: 4, bgcolor: colors.surface, borderColor: colors.border, textAlign: 'center' }}>
            <Box>
              <AutoFixHighOutlined sx={{ fontSize: 32, color: colors.accent, mb: 1 }} />
              <Typography variant="h2" sx={{ mb: 0.75 }}>Выберите документ</Typography>
              <Typography color="text.secondary">Откройте документ из каталога слева, чтобы читать или редактировать его.</Typography>
            </Box>
          </Paper>
        ) : (
          <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2.5 }, bgcolor: colors.background, borderColor: colors.border }}>
            {card.loading && <Loading label="Открываем документ…" />}
            <ErrorAlert error={card.error ?? versions.error ?? version.error} testId="workspace-artifact-error" />
            {card.data && (
              <>
                <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, pb: 1.75, borderBottom: `1px solid ${colors.border}` }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="h1" component="h1" data-testid="workspace-artifact-title" sx={{ overflowWrap: 'anywhere' }}>
                      {documentTitle}
                    </Typography>
                    <Typography variant="body2" sx={{ mt: 0.5, color: colors.secondaryText }}>
                      {card.data.type} · {card.data.owner}
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                    {currentVersion && <StatusChip status={currentVersion.status} />}
                    {documentId && (
                      <Button
                        component={RouterLink}
                        to={`/documents/${documentId}`}
                        size="small"
                        startIcon={<OpenInNewOutlined fontSize="small" />}
                        sx={{ ml: 0.5 }}
                      >
                        Страница документа
                      </Button>
                    )}
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', py: 1.25 }}>
                  {currentVersion && (
                    <>
                      <Typography variant="body2" sx={{ color: colors.secondaryText }}>
                        Версия {currentVersion.number} · {currentVersion.author} · {formatDateTime(currentVersion.createdAt)}
                      </Typography>
                      {canEdit && !editing && (
                        <Button size="small" startIcon={<EditOutlined />} onClick={startEditing} data-testid="document-edit">
                          Редактировать
                        </Button>
                      )}
                      {editing && (
                        <Button
                          size="small"
                          startIcon={<CheckOutlined />}
                          onClick={() => { flushSave(); setEditing(false); }}
                          data-testid="document-edit-done"
                        >
                          Готово
                        </Button>
                      )}
                      {editing && (
                        <Typography variant="caption" role="status" data-testid="draft-save-status" sx={{ color: saveState === 'error' ? 'error.main' : colors.secondaryText }}>
                          {saveState === 'pending' ? 'Изменения будут сохранены автоматически' :
                            saveState === 'saving' ? 'Сохраняю черновик…' :
                              saveState === 'saved' ? 'Черновик сохранён' :
                                saveState === 'error' ? 'Не удалось сохранить черновик' : ''}
                        </Typography>
                      )}
                    </>
                  )}
                </Box>
                <ErrorAlert error={saveError} testId="draft-save-error" />
                {currentVersion ? (
                  version.loading && !version.data ? <Loading label="Загружаем версию…" /> :
                    editing ? (
                      <TextField
                        fullWidth
                        multiline
                        minRows={18}
                        maxRows={50}
                        value={draftText}
                        onChange={(event) => changeText(event.target.value)}
                        aria-label="Текст документа"
                        data-testid="document-editor-input"
                        sx={{ ...fieldSx, mt: 1 }}
                        helperText="Черновик новой версии сохранится автоматически после паузы при вводе."
                      />
                    ) : (
                      <Box data-testid="workspace-artifact-content" sx={{ pt: 1, maxWidth: '80ch', fontFamily: readingFont, fontSize: '1.05rem', lineHeight: 1.8, '& .MuiTypography-root': { fontFamily: readingFont, color: colors.primaryText } }}>
                        <MarkdownContent text={currentVersion.text} dark />
                      </Box>
                    )
                ) : !version.loading && (
                  <Typography color="text.secondary" sx={{ py: 2 }}>У документа пока нет доступной версии.</Typography>
                )}
              </>
            )}
          </Paper>
        )}
      </Box>

      <Paper
        component="aside"
        aria-label="История версий документа"
        data-testid="document-version-history"
        variant="outlined"
        sx={{ gridArea: 'history', minWidth: 0, bgcolor: colors.background, borderColor: colors.border }}
      >
        {!documentId ? (
          <Box sx={{ p: 2 }}>
            <Typography variant="h3" component="h2">История версий</Typography>
            <Typography variant="body2" sx={{ mt: 0.75, color: colors.secondaryText }}>Выберите документ, чтобы увидеть его историю.</Typography>
          </Box>
        ) : versions.loading && !versions.data ? (
          <Loading label="Загружаем историю…" />
        ) : versions.data && versions.data.length > 0 ? (
          <VersionHistoryGraph
            versions={versions.data}
            currentVersionId={card.data?.current?.versionId ?? null}
            selectedVersionId={selectedVersionId}
            onSelect={selectVersion}
            dark
          />
        ) : (
          <Box sx={{ p: 2 }}>
            <Typography variant="h3" component="h2">История версий</Typography>
            <Typography variant="body2" sx={{ mt: 0.75, color: colors.secondaryText }}>История появится после создания первой версии.</Typography>
          </Box>
        )}
      </Paper>
    </Box>
  );
}
