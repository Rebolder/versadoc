import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Paper,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { useSearchParams } from 'react-router-dom';
import { api, get, patch, post } from '../api/client';
import type { AuditRecord, DocumentType, RagSettings, Role, UserInfo, Workspace } from '../api/types';
import { useAuth } from '../auth';
import { BusyBar, ConfirmDialog, EmptyState, ErrorAlert, Loading, htmlInput } from '../components/common';
import { PageLayout, SideTitle } from '../components/PageLayout';
import { MONO_STACK } from '../theme';
import { ROLE_LABEL, formatDateTime } from '../util/format';
import { useLoad } from '../util/useLoad';

type TabKey = 'users' | 'spaces' | 'rag' | 'audit';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'users', label: 'Пользователи' },
  { key: 'spaces', label: 'Пространства и типы документов' },
  { key: 'rag', label: 'Параметры RAG' },
  { key: 'audit', label: 'Журнал аудита' },
];

const ROLES: Role[] = ['READER', 'AUTHOR', 'ADMIN'];

export function AdminPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: TabKey = TABS.some((t) => t.key === raw) ? (raw as TabKey) : 'users';

  const sidebar = (
    <Box>
      <SideTitle>Администрирование</SideTitle>
      <Tabs
        orientation="vertical"
        value={tab}
        onChange={(_, v: TabKey) => setParams({ tab: v }, { replace: true })}
        aria-label="Разделы администрирования"
        sx={{ borderRight: 0, '& .MuiTab-root': { alignItems: 'flex-start', textAlign: 'left', maxWidth: 'none' } }}
      >
        {TABS.map((t) => (
          <Tab key={t.key} value={t.key} label={t.label} id={`admin-tab-${t.key}`} aria-controls={`admin-panel-${t.key}`} data-testid={`admin-tab-${t.key}`} />
        ))}
      </Tabs>
    </Box>
  );

  return (
    <PageLayout sidebar={sidebar} sidebarLabel="Разделы администрирования" title="Администрирование">
      <Box role="tabpanel" id={`admin-panel-${tab}`} aria-labelledby={`admin-tab-${tab}`} data-testid={`admin-panel-${tab}`}>
        {tab === 'users' && <UsersTab />}
        {tab === 'spaces' && <SpacesTab />}
        {tab === 'rag' && <RagTab />}
        {tab === 'audit' && <AuditTab />}
      </Box>
    </PageLayout>
  );
}

function SectionHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 1.5, flexWrap: 'wrap' }}>
      <Typography variant="h2" component="h2" sx={{ flex: 1 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/* ───────────────────────── Пользователи ───────────────────────── */

function ActiveChip({ active }: { active: boolean }) {
  return (
    <Chip
      size="small"
      label={active ? 'Активен' : 'Заблокирован'}
      sx={{
        height: 22,
        bgcolor: active ? '#26372E' : '#3A2928',
        color: active ? '#A8D4B5' : '#E8A6A0',
        border: '1px solid',
        borderColor: active ? '#3D6049' : '#69403D',
      }}
    />
  );
}

function UsersTab() {
  const { user: me } = useAuth();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 300);
  const users = useLoad(() => get<UserInfo[]>('/admin/users', { q: dq }), [dq]);
  const workspaces = useLoad(() => get<Workspace[]>('/admin/workspaces'), []);
  const [createOpen, setCreateOpen] = useState(false);
  const [rolesFor, setRolesFor] = useState<UserInfo | null>(null);
  const [blockFor, setBlockFor] = useState<UserInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function toggleActive() {
    if (!blockFor) return;
    setBusy(true);
    setError(null);
    try {
      await patch<UserInfo>(`/admin/users/${blockFor.userId}`, { active: !blockFor.active });
      setNotice(blockFor.active ? `Пользователь «${blockFor.fullName}» заблокирован.` : `Пользователь «${blockFor.fullName}» разблокирован.`);
      setBlockFor(null);
      users.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const list = users.data ?? [];
  return (
    <Box>
      <SectionHeader title="Пользователи">
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)} data-testid="admin-user-create">
          Создать пользователя
        </Button>
      </SectionHeader>
      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)} sx={{ mb: 2 }} data-testid="admin-notice">
          {notice}
        </Alert>
      )}
      <Box sx={{ maxWidth: 360, mb: 2 }}>
        <TextField
          label="Поиск по имени или адресу"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          slotProps={{ htmlInput: htmlInput('admin-user-search', { maxLength: 200 }) }}
        />
      </Box>
      <ErrorAlert error={users.error} testId="admin-users-error" />
      <ErrorAlert error={workspaces.error} testId="admin-workspaces-error" />
      <Paper variant="outlined">
        <TableContainer>
          <Table aria-label="Пользователи" data-testid="admin-users-table">
            <TableHead>
              <TableRow>
                <TableCell>Имя</TableCell>
                <TableCell>Адрес электронной почты</TableCell>
                <TableCell>Состояние</TableCell>
                <TableCell>Роли в пространствах</TableCell>
                <TableCell align="right">Действия</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.map((u) => {
                const self = u.userId === me?.userId;
                const memberships = (u.memberships ?? []).filter((m) => m.roles.length > 0);
                return (
                  <TableRow key={u.userId} hover data-testid={`admin-user-row-${u.userId}`}>
                    <TableCell sx={{ fontWeight: 500 }}>{u.fullName}</TableCell>
                    <TableCell>{u.email}</TableCell>
                    <TableCell>
                      <ActiveChip active={u.active} />
                    </TableCell>
                    <TableCell>
                      {memberships.length === 0 ? (
                        <Typography variant="body2" color="text.secondary">
                          Нет ролей
                        </Typography>
                      ) : (
                        memberships.map((m) => (
                          <Typography variant="body2" key={m.workspaceId}>
                            <b>{m.workspace}:</b> {m.roles.map((r) => ROLE_LABEL[r]).join(', ')}
                          </Typography>
                        ))
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Button
                        size="small"
                        onClick={() => setRolesFor(u)}
                        disabled={!workspaces.data}
                        data-testid={`admin-user-roles-${u.userId}`}
                        aria-label={`Роли пользователя ${u.fullName}`}
                      >
                        Роли
                      </Button>
                      <Tooltip title={self ? 'Нельзя заблокировать собственную учётную запись' : ''}>
                        <span>
                          <Button
                            size="small"
                            color={u.active ? 'error' : 'primary'}
                            disabled={self}
                            onClick={() => {
                              setError(null);
                              setBlockFor(u);
                            }}
                            data-testid={`admin-user-block-${u.userId}`}
                            aria-label={`${u.active ? 'Заблокировать' : 'Разблокировать'} пользователя ${u.fullName}`}
                          >
                            {u.active ? 'Заблокировать' : 'Разблокировать'}
                          </Button>
                        </span>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
        {users.loading && <Loading label="Загрузка пользователей…" />}
        {!users.loading && !users.error && list.length === 0 && <EmptyState testId="admin-users-empty">Пользователи не найдены.</EmptyState>}
      </Paper>

      {createOpen && (
        <CreateUserDialog
          onClose={() => setCreateOpen(false)}
          onCreated={(u) => {
            setCreateOpen(false);
            setNotice(`Пользователь «${u.fullName}» создан. Назначьте ему роли в рабочих пространствах.`);
            users.reload();
          }}
        />
      )}
      {rolesFor && workspaces.data && (
        <RolesDialog
          user={rolesFor}
          workspaces={workspaces.data}
          onClose={() => setRolesFor(null)}
          onSaved={() => {
            setNotice(`Роли пользователя «${rolesFor.fullName}» сохранены.`);
            setRolesFor(null);
            users.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={!!blockFor}
        title={blockFor?.active ? 'Заблокировать пользователя?' : 'Разблокировать пользователя?'}
        confirmLabel={blockFor?.active ? 'Заблокировать' : 'Разблокировать'}
        confirmTestId="confirm-block"
        color={blockFor?.active ? 'error' : 'primary'}
        busy={busy}
        error={error}
        onConfirm={toggleActive}
        onCancel={() => setBlockFor(null)}
      >
        {blockFor && (
          <Typography>
            {blockFor.active
              ? `Пользователь «${blockFor.fullName}» не сможет войти в систему, пока вы не разблокируете его учётную запись. Его версии и история действий сохранятся.`
              : `Пользователь «${blockFor.fullName}» снова сможет войти в систему с прежними ролями.`}
          </Typography>
        )}
      </ConfirmDialog>
    </Box>
  );
}

function CreateUserDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (u: UserInfo) => void }) {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const valid = emailOk && fullName.trim() !== '' && password.length >= 8;

  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const u = await post<UserInfo>('/admin/users', { email: email.trim(), fullName: fullName.trim(), password });
      onCreated(u);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="user-create-title">
      <DialogTitle id="user-create-title">Создание пользователя</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} testId="user-create-error" />
        <Box component="form" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <TextField
            label="Адрес электронной почты"
            type="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={email !== '' && !emailOk}
            helperText={email !== '' && !emailOk ? 'Введите адрес в формате name@example.org' : ' '}
            slotProps={{ htmlInput: htmlInput('user-create-email') }}
          />
          <TextField
            label="Полное имя"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            slotProps={{ htmlInput: htmlInput('user-create-name', { maxLength: 200 }) }}
          />
          <TextField
            label="Начальный пароль"
            type="password"
            required
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={password !== '' && password.length < 8}
            helperText="От 8 до 128 знаков"
            slotProps={{ htmlInput: htmlInput('user-create-password', { maxLength: 128 }) }}
          />
          <button type="submit" hidden aria-hidden tabIndex={-1} />
          {busy && <BusyBar label="Создание пользователя…" />}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} data-testid="user-create-cancel">
          Отмена
        </Button>
        <Button variant="contained" onClick={submit} disabled={!valid || busy} data-testid="user-create-submit">
          Создать
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function RolesDialog({ user, workspaces, onClose, onSaved }: { user: UserInfo; workspaces: Workspace[]; onClose: () => void; onSaved: () => void }) {
  const initial = useMemo(() => {
    const m: Record<number, Role[]> = {};
    for (const w of workspaces) m[w.workspaceId] = (user.memberships ?? []).find((x) => x.workspaceId === w.workspaceId)?.roles ?? [];
    return m;
  }, [user, workspaces]);
  const [roles, setRoles] = useState<Record<number, Role[]>>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const changed = workspaces.filter((w) => {
    const a = [...(roles[w.workspaceId] ?? [])].sort().join();
    const b = [...(initial[w.workspaceId] ?? [])].sort().join();
    return a !== b;
  });

  function toggle(wid: number, r: Role) {
    setRoles((all) => {
      const cur = all[wid] ?? [];
      return { ...all, [wid]: cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r] };
    });
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      for (const w of changed) {
        await api<void>('PUT', `/admin/workspaces/${w.workspaceId}/members/${user.userId}`, { json: { roles: roles[w.workspaceId] ?? [] } });
      }
      onSaved();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="roles-title">
      <DialogTitle id="roles-title">Роли: {user.fullName}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} testId="roles-error" />
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Роль «Автор» позволяет создавать и публиковать версии, «Читатель» — просматривать документы и пользоваться ассистентом. Без ролей пользователь не видит документы пространства.
        </Typography>
        {workspaces.length === 0 && <Alert severity="info">Рабочих пространств пока нет. Создайте пространство на вкладке «Пространства и типы документов».</Alert>}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          {workspaces.map((w) => (
            <Box
              component="fieldset"
              key={w.workspaceId}
              data-testid={`roles-ws-${w.workspaceId}`}
              sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, m: 0, px: 1.5, py: 0.5 }}
            >
              <Typography component="legend" variant="h6" sx={{ px: 0.5 }}>
                {w.name}
              </Typography>
              <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
                {ROLES.map((r) => (
                  <FormControlLabel
                    key={r}
                    label={ROLE_LABEL[r]}
                    control={
                      <Checkbox
                        size="small"
                        checked={(roles[w.workspaceId] ?? []).includes(r)}
                        onChange={() => toggle(w.workspaceId, r)}
                        slotProps={{ input: htmlInput(`roles-${w.workspaceId}-${r.toLowerCase()}`) }}
                      />
                    }
                  />
                ))}
              </Box>
            </Box>
          ))}
        </Box>
        {busy && <BusyBar label="Сохранение ролей…" />}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} data-testid="roles-cancel">
          Отмена
        </Button>
        <Button variant="contained" onClick={save} disabled={busy || changed.length === 0} data-testid="roles-save">
          Сохранить
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/* ─────────────── Пространства и типы документов ─────────────── */

function SpacesTab() {
  const workspaces = useLoad(() => get<Workspace[]>('/admin/workspaces'), []);
  const types = useLoad(() => get<DocumentType[]>('/document-types'), []);
  const [wsOpen, setWsOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <Box>
      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)} sx={{ mb: 2 }} data-testid="admin-notice">
          {notice}
        </Alert>
      )}
      <SectionHeader title="Рабочие пространства">
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setWsOpen(true)} data-testid="workspace-create-btn">
          Создать пространство
        </Button>
      </SectionHeader>
      <ErrorAlert error={workspaces.error} testId="workspaces-error" />
      <Paper variant="outlined" sx={{ mb: 4 }}>
        <TableContainer>
          <Table aria-label="Рабочие пространства" data-testid="workspaces-table">
            <TableHead>
              <TableRow>
                <TableCell>Название</TableCell>
                <TableCell>Описание</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {(workspaces.data ?? []).map((w) => (
                <TableRow key={w.workspaceId} data-testid={`workspace-row-${w.workspaceId}`}>
                  <TableCell sx={{ fontWeight: 500 }}>{w.name}</TableCell>
                  <TableCell>{w.description || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        {workspaces.loading && <Loading />}
        {!workspaces.loading && !workspaces.error && (workspaces.data ?? []).length === 0 && <EmptyState>Рабочих пространств пока нет.</EmptyState>}
      </Paper>

      <SectionHeader title="Типы документов">
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setTypeOpen(true)} data-testid="doctype-create-btn">
          Добавить тип
        </Button>
      </SectionHeader>
      <ErrorAlert error={types.error} testId="doctypes-error" />
      <Paper variant="outlined">
        <TableContainer>
          <Table aria-label="Типы документов" data-testid="doctypes-table">
            <TableHead>
              <TableRow>
                <TableCell>Название</TableCell>
                <TableCell>Описание</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {(types.data ?? []).map((t) => (
                <TableRow key={t.typeId} data-testid={`doctype-row-${t.typeId}`}>
                  <TableCell sx={{ fontWeight: 500 }}>{t.name}</TableCell>
                  <TableCell>{t.description || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        {types.loading && <Loading />}
        {!types.loading && !types.error && (types.data ?? []).length === 0 && <EmptyState>Типов документов пока нет.</EmptyState>}
      </Paper>

      {wsOpen && (
        <NameDescDialog
          title="Создание рабочего пространства"
          path="/admin/workspaces"
          maxName={200}
          prefix="workspace"
          onClose={() => setWsOpen(false)}
          onDone={(name) => {
            setWsOpen(false);
            setNotice(`Пространство «${name}» создано.`);
            workspaces.reload();
          }}
        />
      )}
      {typeOpen && (
        <NameDescDialog
          title="Добавление типа документа"
          path="/admin/document-types"
          maxName={100}
          prefix="doctype"
          onClose={() => setTypeOpen(false)}
          onDone={(name) => {
            setTypeOpen(false);
            setNotice(`Тип документа «${name}» добавлен.`);
            types.reload();
          }}
        />
      )}
    </Box>
  );
}

function NameDescDialog(props: {
  title: string;
  path: string;
  maxName: number;
  prefix: string;
  onClose: () => void;
  onDone: (name: string) => void;
}) {
  const { title, path, maxName, prefix, onClose, onDone } = props;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const valid = name.trim() !== '';

  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await post(path, { name: name.trim(), description: description.trim() || undefined });
      onDone(name.trim());
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby={`${prefix}-title`}>
      <DialogTitle id={`${prefix}-title`}>{title}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} testId={`${prefix}-error`} />
        <Box component="form" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <TextField
            label="Название"
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            slotProps={{ htmlInput: htmlInput(`${prefix}-name`, { maxLength: maxName }) }}
          />
          <TextField
            label="Описание"
            multiline
            minRows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            slotProps={{ htmlInput: htmlInput(`${prefix}-desc`, { maxLength: 500 }) }}
          />
          <button type="submit" hidden aria-hidden tabIndex={-1} />
          {busy && <BusyBar label="Сохранение…" />}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} data-testid={`${prefix}-cancel`}>
          Отмена
        </Button>
        <Button variant="contained" onClick={submit} disabled={!valid || busy} data-testid={`${prefix}-submit`}>
          Создать
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/* ───────────────────────── Параметры RAG ───────────────────────── */

const RAG_ROWS: { key: keyof RagSettings; label: string; hint: string }[] = [
  { key: 'embeddingModel', label: 'Модель эмбеддингов', hint: 'Модель, строящая векторы фрагментов и вопросов' },
  { key: 'dimension', label: 'Размерность вектора', hint: 'Число компонент вектора' },
  { key: 'chunkSize', label: 'Размер фрагмента', hint: 'Знаков в одном фрагменте текста версии' },
  { key: 'chunkOverlap', label: 'Перекрытие фрагментов', hint: 'Знаков, общих у соседних фрагментов' },
  { key: 'topK', label: 'Число фрагментов в запросе (top-K)', hint: 'Сколько ближайших фрагментов берётся для ответа' },
  { key: 'minScore', label: 'Порог релевантности', hint: 'Фрагменты с меньшей оценкой отбрасываются' },
  { key: 'contextLimit', label: 'Предел контекста', hint: 'Знаков контекста, передаваемых модели' },
  { key: 'questionLimit', label: 'Предел длины вопроса', hint: 'Знаков в вопросе пользователя' },
];

function RagTab() {
  const rag = useLoad(() => get<RagSettings>('/admin/rag'), []);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<number | null>(null);

  async function reindex() {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ jobsCreated: number }>('/admin/rag/reindex');
      setResult(r?.jobsCreated ?? 0);
      setConfirm(false);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box>
      <SectionHeader title="Параметры RAG">
        <Button variant="contained" onClick={() => { setError(null); setConfirm(true); }} data-testid="rag-reindex-btn">
          Переиндексировать
        </Button>
      </SectionHeader>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Значения задаются конфигурацией развёртывания и в интерфейсе только отображаются.
      </Typography>
      {result !== null && (
        <Alert severity="success" onClose={() => setResult(null)} sx={{ mb: 2 }} data-testid="reindex-result">
          Переиндексация запущена. Создано заданий индексации: {result}.
        </Alert>
      )}
      <ErrorAlert error={rag.error} testId="rag-error" />
      {rag.loading && <Loading />}
      {rag.data && (
        <Paper variant="outlined">
          <TableContainer>
            <Table aria-label="Параметры RAG" data-testid="rag-table">
              <TableHead>
                <TableRow>
                  <TableCell>Параметр</TableCell>
                  <TableCell>Значение</TableCell>
                  <TableCell>Назначение</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {RAG_ROWS.map((r) => (
                  <TableRow key={r.key} data-testid={`rag-${r.key}`}>
                    <TableCell sx={{ fontWeight: 500 }}>{r.label}</TableCell>
                    <TableCell sx={{ fontFamily: MONO_STACK }}>{String(rag.data?.[r.key] ?? '—')}</TableCell>
                    <TableCell sx={{ color: 'text.secondary' }}>{r.hint}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}
      <ConfirmDialog
        open={confirm}
        title="Запустить переиндексацию?"
        confirmLabel="Переиндексировать"
        confirmTestId="confirm-reindex"
        busy={busy}
        error={error}
        onConfirm={reindex}
        onCancel={() => setConfirm(false)}
      >
        <Typography>
          Для всех версий, у которых есть фрагменты (включая заменённые), будут созданы задания индексации. Фрагменты не удаляются, обновляются только векторы. Пока задания выполняются, ответы
          ассистента могут быть менее точными.
        </Typography>
      </ConfirmDialog>
    </Box>
  );
}

/* ───────────────────────── Журнал аудита ───────────────────────── */

const ENTITY_TYPES = ['DOCUMENT', 'VERSION', 'USER', 'WORKSPACE', 'DOCUMENT_TYPE', 'ASSISTANT', 'RAG'];

function detailsText(d?: Record<string, unknown>): string {
  if (!d || Object.keys(d).length === 0) return '—';
  try {
    return JSON.stringify(d);
  } catch {
    return '—';
  }
}

function AuditTab() {
  const [userId, setUserId] = useState('');
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(0);
  const dEntity = useDebounced(entityType.trim(), 350);
  const users = useLoad(() => get<UserInfo[]>('/admin/users'), []);
  const audit = useLoad(() => get<AuditRecord[]>('/admin/audit', { userId, entityType: dEntity, page }), [userId, dEntity, page]);
  const rows = audit.data ?? [];

  return (
    <Box>
      <SectionHeader title="Журнал аудита" />
      <Box sx={{ display: 'flex', gap: 2, mb: 2, maxWidth: 640 }} role="search" aria-label="Фильтры журнала">
        <TextField
          label="Пользователь"
          select
          value={userId}
          onChange={(e) => {
            setUserId(e.target.value);
            setPage(0);
          }}
          slotProps={{ select: { native: true }, inputLabel: { shrink: true }, htmlInput: htmlInput('audit-user-filter') }}
        >
          <option value="">Все пользователи</option>
          {(users.data ?? []).map((u) => (
            <option key={u.userId} value={u.userId}>
              {u.fullName}
            </option>
          ))}
        </TextField>
        <TextField
          label="Тип объекта"
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value);
            setPage(0);
          }}
          slotProps={{ htmlInput: htmlInput('audit-entity-filter', { list: 'audit-entity-types', maxLength: 60 }) }}
        />
        <datalist id="audit-entity-types">
          {ENTITY_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </Box>
      <ErrorAlert error={audit.error} testId="audit-error" />
      <Paper variant="outlined">
        <TableContainer>
          <Table aria-label="Журнал аудита" data-testid="audit-table">
            <TableHead>
              <TableRow>
                <TableCell>Время</TableCell>
                <TableCell>Пользователь</TableCell>
                <TableCell>Действие</TableCell>
                <TableCell>Объект</TableCell>
                <TableCell>Подробности</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={`${r.createdAt}-${i}`} hover data-testid={`audit-row-${i}`}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(r.createdAt)}</TableCell>
                  <TableCell>{r.actor || '—'}</TableCell>
                  <TableCell>{r.action}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {r.entityType}
                    {r.entityId != null ? ` № ${r.entityId}` : ''}
                  </TableCell>
                  <TableCell sx={{ fontFamily: MONO_STACK, fontSize: 12, overflowWrap: 'anywhere', maxWidth: 360 }}>{detailsText(r.details)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        {audit.loading && <Loading label="Загрузка журнала…" />}
        {!audit.loading && !audit.error && rows.length === 0 && <EmptyState testId="audit-empty">Записей не найдено.</EmptyState>}
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 1, p: 1, borderTop: '1px solid', borderColor: 'divider' }}>
          <Typography variant="body2" color="text.secondary" data-testid="audit-page">
            Страница {page + 1}
          </Typography>
          <Button size="small" disabled={page === 0 || audit.loading} onClick={() => setPage((p) => Math.max(0, p - 1))} data-testid="audit-prev">
            Назад
          </Button>
          <Button size="small" disabled={rows.length === 0 || audit.loading} onClick={() => setPage((p) => p + 1)} data-testid="audit-next">
            Вперёд
          </Button>
        </Box>
      </Paper>
    </Box>
  );
}
