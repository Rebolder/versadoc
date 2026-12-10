import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import { get, post } from '../api/client';
import type { DocumentCard, DocumentPage, DocumentType, VersionStatus } from '../api/types';
import { useAuth } from '../auth';
import { BusyBar, EmptyState, ErrorAlert, Loading, StatusChip, htmlInput } from '../components/common';
import { PageLayout, SideTitle } from '../components/PageLayout';
import { formatDate } from '../util/format';
import { useLoad } from '../util/useLoad';

const nativeSelect = { select: { native: true }, inputLabel: { shrink: true } } as const;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function CatalogPage() {
  const { user, authorWorkspaces } = useAuth();
  const [searchParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [workspaceId, setWorkspaceId] = useState(() => searchParams.get('workspaceId') ?? '');
  const [typeId, setTypeId] = useState('');
  const [status, setStatus] = useState<'' | VersionStatus>('');
  const [asOf, setAsOf] = useState('');
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(20);
  const [createOpen, setCreateOpen] = useState(false);
  const dq = useDebounced(q.trim(), 350);

  const types = useLoad(() => get<DocumentType[]>('/document-types'), []);
  const list = useLoad(
    () => get<DocumentPage>('/documents', { q: dq, workspaceId, typeId, asOf, page, size }),
    [dq, workspaceId, typeId, asOf, page, size],
  );

  const workspaces = useMemo(
    () => (user?.memberships ?? []).filter((m) => m.roles.includes('READER') || m.roles.includes('AUTHOR')),
    [user],
  );

  // Статус в API не фильтруется: отбор по статусу показанной версии выполняется на клиенте в пределах страницы.
  const items = (list.data?.items ?? []).filter((d) => !status || d.status === status);
  const total = list.data?.totalElements ?? 0;
  const reset = () => {
    setQ('');
    setWorkspaceId('');
    setTypeId('');
    setStatus('');
    setAsOf('');
    setPage(0);
  };

  const sidebar = (
    <Box component="form" role="search" aria-label="Фильтры каталога" onSubmit={(e) => e.preventDefault()} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <SideTitle>Фильтры</SideTitle>
      <TextField
        label="Поиск по названию"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setPage(0);
        }}
        slotProps={{ htmlInput: htmlInput('catalog-search', { maxLength: 200 }) }}
      />
      <TextField
        label="Рабочее пространство"
        select
        value={workspaceId}
        onChange={(e) => {
          setWorkspaceId(e.target.value);
          setPage(0);
        }}
        slotProps={{ ...nativeSelect, htmlInput: htmlInput('catalog-workspace-filter') }}
      >
        <option value="">Все пространства</option>
        {workspaces.map((w) => (
          <option key={w.workspaceId} value={w.workspaceId}>
            {w.workspace}
          </option>
        ))}
      </TextField>
      <TextField
        label="Тип документа"
        select
        value={typeId}
        onChange={(e) => {
          setTypeId(e.target.value);
          setPage(0);
        }}
        slotProps={{ ...nativeSelect, htmlInput: htmlInput('catalog-type-filter') }}
      >
        <option value="">Все типы</option>
        {(types.data ?? []).map((t) => (
          <option key={t.typeId} value={t.typeId}>
            {t.name}
          </option>
        ))}
      </TextField>
      <TextField
        label="Статус версии"
        select
        value={status}
        onChange={(e) => setStatus(e.target.value as '' | VersionStatus)}
        slotProps={{ ...nativeSelect, htmlInput: htmlInput('catalog-status-filter') }}
        helperText="Применяется к текущей странице списка"
      >
        <option value="">Любой статус</option>
        <option value="PUBLISHED">Опубликована</option>
        <option value="DRAFT">Черновик</option>
        <option value="REPLACED">Заменена</option>
      </TextField>
      <TextField
        label="На дату"
        type="date"
        value={asOf}
        onChange={(e) => {
          setAsOf(e.target.value);
          setPage(0);
        }}
        slotProps={{ inputLabel: { shrink: true }, htmlInput: htmlInput('catalog-asof') }}
        helperText="Версии, действовавшие на выбранную дату"
      />
      <Button onClick={reset} data-testid="catalog-reset" variant="outlined">
        Сбросить фильтры
      </Button>
    </Box>
  );

  return (
    <PageLayout
      sidebar={sidebar}
      sidebarLabel="Фильтры каталога"
      title={
        <Typography variant="h1" component="h1">
          Каталог документов
        </Typography>
      }
      actions={
        authorWorkspaces.length > 0 && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)} data-testid="doc-create-btn">
            Создать документ
          </Button>
        )
      }
    >
      {asOf && (
        <Alert severity="info" sx={{ mb: 2 }} data-testid="asof-notice">
          Показаны версии, действовавшие на {formatDate(asOf)}. Статус версии указан по состоянию на сегодня.
        </Alert>
      )}
      <ErrorAlert error={list.error} testId="catalog-error" />
      <Paper variant="outlined" sx={{ borderRadius: 2, borderColor: 'divider', boxShadow: '0 4px 18px rgba(0,0,0,0.18)', overflow: 'hidden' }}>
        <TableContainer>
          <Table aria-label="Документы" data-testid="catalog-table">
            <TableHead>
              <TableRow>
                <TableCell>Название</TableCell>
                <TableCell>Тип</TableCell>
                <TableCell>Пространство</TableCell>
                <TableCell>Версия</TableCell>
                <TableCell>Статус</TableCell>
                <TableCell>Дата публикации</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((d) => (
                <TableRow key={d.documentId} hover data-testid={`doc-row-${d.documentId}`}>
                  <TableCell sx={{ fontWeight: 500 }}>
                    <Link component={RouterLink} to={`/documents/${d.documentId}`} data-testid={`doc-link-${d.documentId}`}>
                      {d.title}
                    </Link>
                  </TableCell>
                  <TableCell>{d.type}</TableCell>
                  <TableCell>{d.workspace}</TableCell>
                  <TableCell>{d.version}</TableCell>
                  <TableCell>
                    <StatusChip status={d.status} />
                  </TableCell>
                  <TableCell>{formatDate(d.publishedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        {list.loading && <Loading label="Загрузка списка документов…" />}
        {!list.loading && !list.error && items.length === 0 && (
          <EmptyState testId="catalog-empty">
            <Typography>Документы не найдены.</Typography>
            <Typography variant="body2">Измените условия поиска или сбросьте фильтры.</Typography>
          </EmptyState>
        )}
        <TablePagination
          component="div"
          count={total}
          page={page}
          rowsPerPage={size}
          rowsPerPageOptions={[10, 20, 50]}
          onPageChange={(_, p) => setPage(p)}
          onRowsPerPageChange={(e) => {
            setSize(parseInt(e.target.value, 10));
            setPage(0);
          }}
          labelRowsPerPage="Строк на странице:"
          labelDisplayedRows={({ from, to, count }) => `${from}–${to} из ${count}`}
          data-testid="catalog-pagination"
        />
      </Paper>
      {createOpen && <CreateDocumentDialog onClose={() => setCreateOpen(false)} />}
    </PageLayout>
  );
}

function CreateDocumentDialog({ onClose }: { onClose: () => void }) {
  const { authorWorkspaces } = useAuth();
  const navigate = useNavigate();
  const [workspaceId, setWorkspaceId] = useState(String(authorWorkspaces[0]?.workspaceId ?? ''));
  const [typeId, setTypeId] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const valid = workspaceId && typeId && title.trim() && text.trim();

  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const card = await post<DocumentCard>('/documents', {
        workspaceId: Number(workspaceId),
        typeId: typeId,
        title: title.trim(),
        text,
        changeNote: note.trim() || undefined,
      });
      navigate(`/documents/${card.documentId}`, { state: { notice: 'Документ создан. Первая версия сохранена как черновик.' } });
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="create-doc-title">
      <DialogTitle id="create-doc-title">Создание документа</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} testId="create-doc-error" />
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <Box sx={{ display: 'flex', gap: 2 }}>
            <TextField
              label="Рабочее пространство"
              select
              required
              value={workspaceId}
              onChange={(e) => setWorkspaceId(e.target.value)}
              slotProps={{ ...nativeSelect, htmlInput: htmlInput('create-doc-workspace') }}
              helperText="Только пространства, где вы автор"
            >
              {authorWorkspaces.map((w) => (
                <option key={w.workspaceId} value={w.workspaceId}>
                  {w.workspace}
                </option>
              ))}
            </TextField>
            <TextField
              label="Категория документа (любая)"
              required
              value={typeId}
              onChange={(e) => setTypeId(e.target.value.trim())}
              slotProps={{ htmlInput: htmlInput('create-doc-type', { maxLength: 100 }) }}
              helperText="Введите любую категорию, например: Инструкция, Контракт, Отчёт"
            />
          </Box>
          <TextField
            label="Название документа"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            slotProps={{ htmlInput: htmlInput('create-doc-title', { maxLength: 300 }) }}
            helperText={`${title.length} / 300`}
          />
          <TextField
            label="Текст документа (Markdown)"
            required
            multiline
            minRows={8}
            maxRows={14}
            value={text}
            onChange={(e) => setText(e.target.value)}
            slotProps={{ htmlInput: htmlInput('create-doc-text', { style: { fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 13 } }) }}
            helperText="Заголовки разделов оформляйте строками, начинающимися с «#»"
          />
          <TextField
            label="Примечание к первой версии"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            slotProps={{ htmlInput: htmlInput('create-doc-note', { maxLength: 500 }) }}
          />
          {busy && <BusyBar label="Создание документа…" />}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} data-testid="create-doc-cancel">
          Отмена
        </Button>
        <Button variant="contained" onClick={submit} disabled={!valid || busy} data-testid="create-doc-submit">
          Создать
        </Button>
      </DialogActions>
    </Dialog>
  );
}
