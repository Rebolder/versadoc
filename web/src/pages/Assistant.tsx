import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import Send from '@mui/icons-material/Send';
import { useSearchParams } from 'react-router-dom';
import { get, streamPost } from '../api/client';
import type { AnswerResponse, AnswerStatus, AssistantProgressPhase, AssistantProgressResponse, ChatMessage, Citation, DocumentItem, DocumentPage } from '../api/types';
import { useAuth } from '../auth';
import { AssistantProgress, ErrorAlert, Loading, htmlInput } from '../components/common';
import { MarkdownContent } from '../components/MarkdownContent';
import { CitedText, SourcesList } from '../components/Sources';
import { displayChatText } from '../util/chatText';
import { useLoad } from '../util/useLoad';

const MAX_Q = 2000;
const PROGRESS_PHASES = new Set<AssistantProgressPhase>([
  'WAITING', 'VALIDATING', 'SEARCHING', 'PREPARING', 'GENERATING', 'VERIFYING', 'COMPLETE',
]);

interface Msg {
  key: number;
  role: 'user' | 'assistant';
  text: string;
  status?: AnswerStatus;
  citations: Citation[];
  messageId?: number;
  rating?: 1 | -1 | null;
  pending?: boolean;
}

let keySeq = 1;

function needsDocumentSelection(question: string) {
  const normalized = question.toLocaleLowerCase('ru').replace(/ё/g, 'е');
  return /(документ|файл)/.test(normalized) && /(опиши|описать|кратк|суммар|выжимк|обзор|резюме)/.test(normalized);
}

function fromHistory(m: ChatMessage): Msg {
  const citations = m.citations ?? [];
  return {
    key: keySeq++,
    role: m.role,
    text: m.role === 'user' ? displayChatText(m.content) : m.content,
    status: m.role === 'assistant'
      ? m.isRefusal
        ? citations.length > 0 ? 'FRAGMENTS_ONLY' : 'REFUSAL'
        : 'ANSWER'
      : undefined,
    citations,
    messageId: m.messageId,
    rating: m.rating ?? null,
  };
}

export function AssistantPage() {
  const { user } = useAuth();
  const workspaces = (user?.memberships ?? []).filter((m) => m.roles.includes('READER') || m.roles.includes('AUTHOR'));
  const availableDocuments = useLoad(
    () => get<DocumentPage>('/documents', { page: 0, size: 100 }),
    [],
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const routeSessionId = Number(searchParams.get('sessionId')) || null;

  const [sessionId, setSessionId] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [question, setQuestion] = useState('');
  const [workspaceId, setWorkspaceId] = useState('');
  const [selectedDocumentId, setSelectedDocumentId] = useState<number | null>(null);
  const [pendingDocumentQuestion, setPendingDocumentQuestion] = useState<string | null>(null);
  const [asOf, setAsOf] = useState('');
  const [loading, setLoading] = useState(false);
  const [progressPhase, setProgressPhase] = useState<AssistantProgressPhase>('WAITING');
  const [progressNotice, setProgressNotice] = useState<string | null>(null);
  const [histLoading, setHistLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const progressController = useRef<AbortController | null>(null);
  const documentsForSelection = (availableDocuments.data?.items ?? []).filter(
    (document) => !workspaceId || document.workspaceId === Number(workspaceId),
  );
  const selectedDocument = availableDocuments.data?.items.find((document) => document.documentId === selectedDocumentId);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [msgs.length, loading, pendingDocumentQuestion]);

  useEffect(() => () => progressController.current?.abort(), []);

  useEffect(() => {
    if (routeSessionId == null) {
      setSessionId(null);
      setMsgs([]);
      setHistLoading(false);
      setError(null);
      setQuestion('');
      setWorkspaceId('');
      setSelectedDocumentId(null);
      setPendingDocumentQuestion(null);
      return;
    }

    let active = true;
    setHistLoading(true);
    setError(null);
    get<ChatMessage[]>(`/assistant/sessions/${routeSessionId}/messages`)
      .then((list) => {
        if (!active) return;
        setSessionId(routeSessionId);
        setWorkspaceId('');
        const history = list.map(fromHistory);
        setMsgs(history);
        const citedDocuments = new Set(
          history.filter((message) => message.role === 'assistant').flatMap((message) => message.citations.map((citation) => citation.documentId)),
        );
        setSelectedDocumentId(citedDocuments.size === 1 ? [...citedDocuments][0] : null);
      })
      .catch((e) => {
        if (active) setError(e);
      })
      .finally(() => {
        if (active) setHistLoading(false);
      });
    return () => {
      active = false;
    };
  }, [routeSessionId]);

  async function submitQuestion(q: string, documentId = selectedDocumentId ?? undefined) {
    if (!q || loading || histLoading || q.length > MAX_Q) return;
    const userMessage: Msg = { key: keySeq++, role: 'user', text: q, citations: [] };
    setMsgs((current) => [...current, userMessage]);
    setQuestion('');
    setLoading(true);
    setError(null);
    setProgressPhase('WAITING');
    setProgressNotice(null);
    const progressId = window.crypto.randomUUID();
    const controller = new AbortController();
    progressController.current = controller;
    void monitorProgress(progressId, controller.signal);
    const answerKey = keySeq++;
    setMsgs((m) => [...m, { key: answerKey, role: 'assistant', text: '', citations: [], pending: true }]);
    try {
      let streamedText = '';
      const finalResult: { value: AnswerResponse | null } = { value: null };
      await streamPost('/assistant/questions/stream', {
        question: q,
        progressId,
        sessionId: sessionId ?? undefined,
        workspaceId: workspaceId ? Number(workspaceId) : undefined,
        documentId,
        asOf: asOf || undefined,
      }, (event, data) => {
        if (event === 'delta') {
          const delta = JSON.parse(data) as string;
          streamedText += delta;
          setMsgs((current) => current.map((message) => message.key === answerKey ? { ...message, text: streamedText, pending: true } : message));
        } else if (event === 'final') {
          finalResult.value = JSON.parse(data) as AnswerResponse;
        } else if (event === 'error') {
          const problem = JSON.parse(data) as { status?: number; title?: string; detail?: string };
          throw new Error(problem.detail ?? problem.title ?? 'Поток ответа завершился ошибкой');
        }
      }, controller.signal);
      const res = finalResult.value;
      if (!res) throw new Error('Поток ответа завершился без итогового сообщения');
      setMsgs((current) => current.map((message) => message.key === answerKey ? {
        ...message,
        text: res.text,
        status: res.status,
        citations: res.citations ?? [],
        messageId: res.messageId,
        rating: null,
        pending: false,
      } : message));
      if (res.sessionId && res.sessionId !== sessionId) {
        setSessionId(res.sessionId);
        setSearchParams({ sessionId: String(res.sessionId) });
      }
    } catch (e) {
      setMsgs((current) => current.filter((message) => message.key !== answerKey || message.text.length > 0));
      setError(e);
    } finally {
      controller.abort();
      if (progressController.current === controller) progressController.current = null;
      setLoading(false);
    }
  }

  async function monitorProgress(progressId: string, signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        const status = await get<AssistantProgressResponse>(`/assistant/questions/${progressId}/progress`, undefined, signal);
        if (signal.aborted) return;
        if (!PROGRESS_PHASES.has(status.phase)) throw new Error('Неизвестный этап обработки ответа');
        setProgressPhase(status.phase);
        setProgressNotice(null);
      } catch {
        if (signal.aborted) return;
        setProgressNotice('Этап обработки временно недоступен. Ожидаю готовый ответ.');
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 650));
    }
  }

  function ask() {
    const q = question.trim();
    if (!q || loading || histLoading || q.length > MAX_Q) return;
    if (!selectedDocumentId && needsDocumentSelection(q)) {
      setPendingDocumentQuestion(q);
      setQuestion('');
      return;
    }
    void submitQuestion(q);
  }

  function chooseDocument(document: DocumentItem) {
    if (!pendingDocumentQuestion) return;
    const q = pendingDocumentQuestion;
    setSelectedDocumentId(document.documentId);
    setPendingDocumentQuestion(null);
    void submitQuestion(q, document.documentId);
  }

  const lastAssistantKey = [...msgs].reverse().find((m) => m.role === 'assistant')?.key;
  const tooLong = question.length > MAX_Q;
  const showCounter = question.length >= MAX_Q - 200;

  return (
    <Box sx={{ display: 'flex', flex: 1, minWidth: 0, minHeight: 0, height: '100%', overflow: 'hidden' }}>
      <Box
        component="section"
        aria-label="Диалог с ассистентом"
        sx={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, maxWidth: 920, width: '100%', mx: 'auto', px: { xs: 1.5, sm: 3 }, pt: { xs: 1.5, sm: 3 } }}
      >
        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', pb: 3, scrollbarWidth: 'none', msOverflowStyle: 'none', '&::-webkit-scrollbar': { display: 'none' } }} data-testid="chat-scroll">
          <Box sx={{ mb: 3, pt: 0.5 }}>
            <Typography variant="h1" component="h1" sx={{ mb: 0.5, fontSize: { xs: '1.45rem', sm: '1.7rem' } }}>
              Ассистент
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Ответы по документам ваших рабочих пространств
            </Typography>
          </Box>
          {histLoading && <Loading label="Загрузка диалога…" />}
          {msgs.length === 0 && !histLoading && (
            <Paper variant="outlined" data-testid="assistant-hint" sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: 3, bgcolor: 'rgba(255,255,255,0.025)', borderColor: 'divider' }}>
              <Typography variant="subtitle1" sx={{ mb: 0.5, fontWeight: 600 }}>С чего начнём?</Typography>
              <Typography variant="body2" color="text.secondary">
                Задайте вопрос по документам, например: «Сколько дней ежегодного оплачиваемого отпуска положено сотруднику?»
              </Typography>
            </Paper>
          )}
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} aria-live="polite">
            {msgs.map((m, i) =>
              m.role === 'user' ? (
                <Box key={m.key} sx={{ alignSelf: 'flex-end', maxWidth: { xs: '92%', sm: '82%' } }} data-testid={m.key === msgs[msgs.length - 2]?.key ? 'user-question' : undefined}>
                  <Paper sx={{ bgcolor: '#343330', color: 'text.primary', px: { xs: 1.75, sm: 2.25 }, py: 1.5, borderRadius: '20px 20px 6px 20px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.65, boxShadow: '0 4px 16px rgba(0,0,0,0.12)' }}>{m.text}</Paper>
                </Box>
              ) : (
                <AssistantMessage
                  key={m.key}
                  msg={m}
                  prefix={m.key === lastAssistantKey ? '' : `h${i}-`}
                  loading={Boolean(loading && m.key === lastAssistantKey && m.role === 'assistant' && m.pending)}
                  progressPhase={progressPhase}
                  progressNotice={progressNotice}
                />
              ),
            )}
          </Box>
          {pendingDocumentQuestion && (
            <Paper variant="outlined" data-testid="assistant-document-picker" sx={{ mt: 2, p: 1.5, maxWidth: 720 }}>
              <Typography variant="subtitle1">Какой документ описать?</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                «{pendingDocumentQuestion}»
              </Typography>
              {availableDocuments.loading && <Loading label="Загружаю доступные документы…" />}
              <ErrorAlert error={availableDocuments.error} testId="assistant-document-picker-error" />
              {!availableDocuments.loading && !availableDocuments.error && documentsForSelection.length === 0 && (
                <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
                  В выбранном пространстве нет доступных документов.
                </Typography>
              )}
              {documentsForSelection.length > 0 && (
                <List dense disablePadding sx={{ mt: 0.75 }}>
                  {documentsForSelection.map((document) => (
                    <ListItemButton
                      key={document.documentId}
                      onClick={() => chooseDocument(document)}
                      data-testid={`assistant-document-option-${document.documentId}`}
                      sx={{ borderRadius: 1 }}
                    >
                      <ListItemText primary={document.title} secondary={`${document.workspace} · версия ${document.version}`} />
                    </ListItemButton>
                  ))}
                </List>
              )}
              <Button size="small" onClick={() => { setQuestion(pendingDocumentQuestion); setPendingDocumentQuestion(null); }}>
                Отмена
              </Button>
            </Paper>
          )}
          <div ref={endRef} />
        </Box>

        <Box component="footer" data-testid="assistant-composer" sx={{ flexShrink: 0, py: { xs: 1.25, sm: 2 }, bgcolor: 'background.default' }}>
          <ErrorAlert error={error} testId="assistant-error" onClose={() => setError(null)} />
          <Paper variant="outlined" sx={{ p: { xs: 1.25, sm: 1.75 }, borderRadius: 3, bgcolor: '#222220', borderColor: '#41403D', boxShadow: '0 12px 36px rgba(0,0,0,0.22)' }}>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.25, mb: 1.25 }}>
            <TextField
              label="Рабочее пространство (необязательно)"
              sx={{ flex: '1 1 220px', minWidth: 0 }}
              select
              value={workspaceId}
              onChange={(e) => {
                setWorkspaceId(e.target.value);
                setSelectedDocumentId(null);
              }}
              slotProps={{ select: { native: true }, inputLabel: { shrink: true }, htmlInput: htmlInput('assistant-workspace') }}
            >
              <option value="">Все доступные пространства</option>
              {workspaces.map((w) => (
                <option key={w.workspaceId} value={w.workspaceId}>
                  {w.workspace}
                </option>
              ))}
            </TextField>
            {selectedDocument && (
              <Chip
                label={`Документ: ${selectedDocument.title}`}
                onDelete={() => setSelectedDocumentId(null)}
                data-testid="assistant-selected-document"
                sx={{ alignSelf: 'center', maxWidth: '100%' }}
              />
            )}
            <TextField
              label="На дату"
              sx={{ flex: '1 1 160px', minWidth: 0 }}
              type="date"
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: htmlInput('assistant-asof') }}
              helperText={asOf ? 'Ответ по версиям, действовавшим на эту дату' : 'Пусто: по актуальным версиям'}
            />
          </Box>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-end' }}>
            <TextField
              label="Ваш вопрос"
              sx={{ flex: 1, minWidth: 0 }}
              multiline
              minRows={1}
              maxRows={6}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void ask();
                }
              }}
              error={tooLong}
              inputRef={inputRef}
              slotProps={{ htmlInput: htmlInput('question-input', { maxLength: MAX_Q, 'aria-describedby': showCounter ? 'q-counter' : undefined }) }}
              helperText={showCounter ? (
                <span id="q-counter" data-testid="question-counter">
                  {question.length} / {MAX_Q}
                </span>
              ) : undefined}
            />
            <Button
              variant="contained"
              endIcon={<Send />}
              onClick={ask}
              disabled={!question.trim() || loading || histLoading || tooLong}
              data-testid="ask-btn"
              sx={{ height: 42, minWidth: 104, flexShrink: 0, alignSelf: 'flex-end', borderRadius: 2.5 }}
            >
              Спросить
            </Button>
          </Box>
          </Paper>
        </Box>
      </Box>
    </Box>
  );
}

function AssistantMessage({ msg, prefix, loading, progressPhase, progressNotice }: { msg: Msg; prefix: string; loading: boolean; progressPhase: AssistantProgressPhase; progressNotice: string | null }) {
  const [active, setActive] = useState<number | null>(null);
  const status = msg.status ?? 'ANSWER';

  function cite(n: number) {
    setActive(n);
    setTimeout(() => document.getElementById(`${prefix}source-${n}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50);
  }

  return (
    <Paper
      variant="outlined"
      sx={{
        p: { xs: 1.5, sm: 2.25 },
        maxWidth: '96%',
        borderRadius: 3,
        bgcolor: 'rgba(255,255,255,0.018)',
        borderColor: 'rgba(255,255,255,0.07)',
        animation: 'assistantAnswerReveal 320ms ease-out both',
        '@keyframes assistantAnswerReveal': {
          from: { opacity: 0, transform: 'translateY(7px)' },
          to: { opacity: 1, transform: 'translateY(0)' },
        },
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
      data-testid={`${prefix}answer`}
    >
      {msg.pending && (
        <>
          {!msg.text && loading && <AssistantProgress phase={progressPhase} notice={progressNotice} testId="assistant-busy" />}
          {msg.text && (
            <Box data-testid={`${prefix}answer-text`} sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.7 }}>
              {msg.text}
              <Box component="span" aria-hidden sx={{ display: 'inline-block', ml: 0.5, width: 6, height: 16, verticalAlign: 'text-bottom', bgcolor: 'primary.main', borderRadius: 1, animation: 'streamCursor 900ms steps(2, start) infinite', '@keyframes streamCursor': { to: { opacity: 0 } }, '@media (prefers-reduced-motion: reduce)': { animation: 'none' } }} />
            </Box>
          )}
        </>
      )}
      {!msg.pending && status === 'ANSWER' && (
        <Box data-testid={`${prefix}answer-text`}>
          <CitedText text={msg.text} citations={msg.citations} onCite={cite} idPrefix={prefix} />
        </Box>
      )}
      {!msg.pending && status === 'REFUSAL' && (
        <Alert severity="info" data-testid={`${prefix}answer-text`}>
          <MarkdownContent text={msg.text || 'Данных для ответа недостаточно'} />
        </Alert>
      )}
      {!msg.pending && status === 'FRAGMENTS_ONLY' && (
        <Box data-testid={`${prefix}answer-text`}>
          <Alert severity="warning" sx={{ mb: 1 }}>
            Связный ответ сформировать не удалось. Ниже показаны найденные фрагменты документов, которые могут быть полезны.
          </Alert>
          {msg.text && <CitedText text={msg.text} citations={msg.citations} onCite={cite} idPrefix={prefix} />}
        </Box>
      )}

      {!msg.pending && msg.citations.length > 0 && (
        <Box sx={{ mt: 1.5 }}>
          <Typography variant="h5" component="h3" sx={{ mb: 0.75 }}>
            {status === 'FRAGMENTS_ONLY' ? 'Найденные фрагменты' : 'Источники'}
          </Typography>
          <SourcesList citations={msg.citations} active={active} onToggle={(n) => setActive((a) => (a === n ? null : n))} idPrefix={prefix} alwaysExpanded={status === 'FRAGMENTS_ONLY'} />
        </Box>
      )}

    </Paper>
  );
}
