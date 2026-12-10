import { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import PeopleAltOutlined from '@mui/icons-material/PeopleAltOutlined';
import { Link as RouterLink } from 'react-router-dom';
import { api, get, post } from '../api/client';
import type { Role, UserInfo, Workspace } from '../api/types';
import { useAuth } from '../auth';
import { BusyBar, EmptyState, ErrorAlert, Loading, htmlInput } from '../components/common';
import { PageLayout, SideTitle } from '../components/PageLayout';
import { ROLE_LABEL } from '../util/format';
import { useLoad } from '../util/useLoad';

const ROLES: Role[] = ['READER', 'AUTHOR', 'ADMIN'];

export function WorkspacesPage() {
  const { isAdmin, user, refreshUser } = useAuth();
  const [createOpen, setCreateOpen] = useState(false);
  const [membersFor, setMembersFor] = useState<Workspace | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canManageWorkspaces = isAdmin || (user?.memberships ?? []).some((m) => m.roles.includes('ADMIN'));
  const spaces = useLoad(
    () => canManageWorkspaces
      ? get<Workspace[]>('/admin/workspaces')
      : get<UserInfo>('/me').then((me) => me.memberships.map((m): Workspace => ({ workspaceId: m.workspaceId, name: m.workspace, description: m.description }))),
    [canManageWorkspaces],
  );
  const users = useLoad(() => canManageWorkspaces ? get<UserInfo[]>('/admin/users') : Promise.resolve([]), [canManageWorkspaces]);
  const workspaces = spaces.data ?? [];
  const currentMemberships = user?.memberships ?? [];
  const canManageWorkspace = (workspaceId: number) => isAdmin || currentMemberships.some((m) => m.workspaceId === workspaceId && m.roles.includes('ADMIN'));

  const sidebar = (
    <Box>
      <SideTitle>Рабочие пространства</SideTitle>
      <Typography variant="caption" color="text.secondary" sx={{ mb: 2 }}>
        Откройте каталог пространства. Администраторы пространства могут управлять его участниками и ролями.
      </Typography>
    </Box>
  );

  async function createWorkspace() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await post<Workspace>('/admin/workspaces', {
        name: name.trim(),
        description: description.trim() || undefined,
      });
      // Создатель сразу получает доступ к каталогу и управлению этим пространством.
      await refreshUser();
      setCreateOpen(false);
      setName('');
      setDescription('');
      setNotice(`Пространство «${created.name}» создано. Вы стали его администратором.`);
      spaces.reload();
      users.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageLayout
      sidebar={sidebar}
      sidebarLabel="Рабочие пространства"
      title={<Typography variant="h1" component="h1">Рабочие пространства</Typography>}
      actions={(
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setError(null); setCreateOpen(true); }} data-testid="workspace-create-btn-header">
          Создать пространство
        </Button>
      )}
    >
      {notice && <Alert severity="success" onClose={() => setNotice(null)} sx={{ mb: 2 }} data-testid="workspace-notice">{notice}</Alert>}
      <ErrorAlert error={spaces.error} testId="workspaces-error" />
      {spaces.loading && <Loading label="Загрузка пространств…" />}
      {!spaces.loading && !spaces.error && workspaces.length === 0 && (
        <EmptyState testId="workspaces-empty">
          <Typography>У вас пока нет рабочих пространств.</Typography>
          {isAdmin && <Typography variant="body2">Создайте пространство кнопкой выше.</Typography>}
        </EmptyState>
      )}
      {!spaces.loading && !spaces.error && workspaces.length > 0 && (
        <Paper variant="outlined" sx={{ borderRadius: 2, borderColor: 'divider', overflow: 'hidden' }}>
          <TableContainer>
            <Table aria-label="Рабочие пространства" data-testid="workspaces-table">
              <TableHead>
                <TableRow>
                  <TableCell>Название</TableCell>
                  <TableCell>Описание</TableCell>
                  {!isAdmin && <TableCell>Ваши роли</TableCell>}
                  {isAdmin && <TableCell>Участники</TableCell>}
                  <TableCell align="right">Действия</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {workspaces.map((workspace) => {
                  const membership = currentMemberships.find((m) => m.workspaceId === workspace.workspaceId);
                  const memberCount = (users.data ?? []).filter((u) => u.memberships.some((m) => m.workspaceId === workspace.workspaceId && m.roles.length > 0)).length;
                  const canManage = canManageWorkspace(workspace.workspaceId);
                  return (
                    <TableRow key={workspace.workspaceId} hover data-testid={`workspace-row-${workspace.workspaceId}`}>
                      <TableCell sx={{ fontWeight: 500 }}>{workspace.name}</TableCell>
                      <TableCell>{workspace.description || '—'}</TableCell>
                      {!isAdmin && <TableCell>{membership?.roles.map((r) => ROLE_LABEL[r]).join(', ') || '—'}</TableCell>}
                      {canManage && <TableCell>{users.loading ? '…' : memberCount}</TableCell>}
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Button
                          size="small"
                          component={RouterLink}
                          to={`/catalog?workspaceId=${workspace.workspaceId}`}
                          data-testid={`workspace-open-${workspace.workspaceId}`}
                        >Открыть документы</Button>
                        {canManage && (
                          <Button
                            size="small"
                            startIcon={<PeopleAltOutlined />}
                            onClick={() => setMembersFor(workspace)}
                            data-testid={`workspace-members-${workspace.workspaceId}`}
                          >Участники</Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}

      {createOpen && (
        <Dialog open onClose={busy ? undefined : () => setCreateOpen(false)} maxWidth="sm" fullWidth aria-labelledby="create-ws-title">
          <DialogTitle id="create-ws-title">Создание рабочего пространства</DialogTitle>
          <DialogContent>
            <ErrorAlert error={error} testId="create-ws-error" />
            <Box component="form" onSubmit={(e) => { e.preventDefault(); void createWorkspace(); }} sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
              <TextField
                label="Название пространства"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                slotProps={{ htmlInput: htmlInput('workspace-create-name', { maxLength: 200 }) }}
                helperText={`${name.length} / 200`}
              />
              <TextField
                label="Описание"
                multiline
                minRows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                slotProps={{ htmlInput: htmlInput('workspace-create-description', { maxLength: 500 }) }}
                helperText={`${description.length} / 500`}
              />
              {busy && <BusyBar label="Создание пространства…" />}
            </Box>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setCreateOpen(false)} disabled={busy} data-testid="workspace-create-cancel">Отмена</Button>
            <Button variant="contained" onClick={() => void createWorkspace()} disabled={!name.trim() || busy} data-testid="workspace-create-submit">Создать</Button>
          </DialogActions>
        </Dialog>
      )}

      {membersFor && (
        <MembersDialog
          workspace={membersFor}
          users={users.data ?? []}
          loading={users.loading}
          onClose={() => setMembersFor(null)}
          onSaved={() => {
            setMembersFor(null);
            setNotice(`Участники пространства «${membersFor.name}» обновлены.`);
            users.reload();
          }}
        />
      )}
    </PageLayout>
  );
}

function MembersDialog({
  workspace,
  users,
  loading,
  onClose,
  onSaved,
}: {
  workspace: Workspace;
  users: UserInfo[];
  loading: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const members = useMemo(() => users.filter((u) => u.memberships.some((m) => m.workspaceId === workspace.workspaceId && m.roles.length > 0)), [users, workspace.workspaceId]);
  const [selectedId, setSelectedId] = useState('');
  const selected = users.find((u) => String(u.userId) === selectedId);
  const initialRoles = selected?.memberships.find((m) => m.workspaceId === workspace.workspaceId)?.roles ?? [];
  const [roles, setRoles] = useState<Role[]>([]);
  const [dirtyUserId, setDirtyUserId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function chooseUser(id: string) {
    setSelectedId(id);
    const user = users.find((u) => String(u.userId) === id);
    setRoles(user?.memberships.find((m) => m.workspaceId === workspace.workspaceId)?.roles ?? []);
    setDirtyUserId(id);
    setError(null);
  }

  async function save() {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api<void>('PUT', `/admin/workspaces/${workspace.workspaceId}/members/${selected.userId}`, { json: { roles } });
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const originalRoles = dirtyUserId === selectedId ? initialRoles : [];
  const changed = [...roles].sort().join() !== [...originalRoles].sort().join();

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="workspace-members-title">
      <DialogTitle id="workspace-members-title">Участники: {workspace.name}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} testId="workspace-members-error" />
        {loading ? <Loading label="Загрузка пользователей…" /> : (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Выберите существующего пользователя и назначьте роли. Чтобы убрать доступ, снимите все роли и сохраните.
            </Typography>
            <TextField
              select
              fullWidth
              label="Участник"
              value={selectedId}
              onChange={(e) => chooseUser(e.target.value)}
              slotProps={{ select: { native: true }, inputLabel: { shrink: true }, htmlInput: htmlInput('workspace-member-select') }}
              sx={{ mb: 2 }}
            >
              <option value="">Выберите пользователя</option>
              {users.map((u) => <option key={u.userId} value={u.userId}>{u.fullName} — {u.email}{members.some((m) => m.userId === u.userId) ? ' (участник)' : ''}</option>)}
            </TextField>
            {selected && (
              <Box component="fieldset" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, px: 1.5, py: 0.5, m: 0 }}>
                <Typography component="legend" variant="body2" sx={{ px: 0.5 }}>Роли в пространстве</Typography>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                  {ROLES.map((role) => (
                    <FormControlLabel
                      key={role}
                      label={ROLE_LABEL[role]}
                      control={<Checkbox checked={roles.includes(role)} onChange={() => setRoles((current) => current.includes(role) ? current.filter((r) => r !== role) : [...current, role])} slotProps={{ input: htmlInput(`workspace-member-role-${role.toLowerCase()}`) }} />}
                    />
                  ))}
                </Box>
              </Box>
            )}
            {busy && <BusyBar label="Сохранение ролей…" />}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} data-testid="workspace-members-cancel">Закрыть</Button>
        <Button variant="contained" onClick={() => void save()} disabled={!selected || !changed || busy} data-testid="workspace-members-save">Сохранить роли</Button>
      </DialogActions>
    </Dialog>
  );
}
