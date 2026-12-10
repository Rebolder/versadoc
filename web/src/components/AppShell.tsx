import { Avatar, Box, Collapse, List, ListItemButton, ListItemIcon, ListItemText, Tooltip, Typography, useMediaQuery, useTheme } from '@mui/material';
import LogoutIcon from '@mui/icons-material/Logout';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import AssessmentOutlined from '@mui/icons-material/AssessmentOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import AddCommentOutlined from '@mui/icons-material/AddCommentOutlined';
import BusinessOutlined from '@mui/icons-material/Business';
import ExpandLess from '@mui/icons-material/ExpandLess';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { useState } from 'react';
import { Link as RouterLink, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { get } from '../api/client';
import type { DocumentPage, SessionSummary } from '../api/types';
import { useAuth } from '../auth';
import { ErrorAlert } from './common';
import { useLoad } from '../util/useLoad';
import { displayChatText } from '../util/chatText';

const navSx = {
  minHeight: 40,
  px: { xs: 1.25, sm: 1.5 },
  borderRadius: 1.5,
  color: 'text.primary',
  '&[aria-current="page"]': { bgcolor: '#303030', color: '#F0EFEC' },
  '&:hover': { bgcolor: '#292929' },
  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -3 },
};

export function AppShell() {
  const { user, isAdmin, canRead, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const activeSessionId = new URLSearchParams(location.search).get('sessionId');
  const activeDocumentId = new URLSearchParams(location.search).get('documentId');
  const theme = useTheme();
  const compact = useMediaQuery(theme.breakpoints.down('sm'));
  const isAssistant = location.pathname === '/assistant';
  const [catalogExpanded, setCatalogExpanded] = useState(true);
  const documents = useLoad(() => canRead ? get<DocumentPage>('/documents', { page: 0, size: 100 }) : Promise.resolve({ items: [], page: 0, totalElements: 0 }), [canRead]);
  const sessions = useLoad(
    () => (isAssistant ? get<SessionSummary[]>('/assistant/sessions') : Promise.resolve([])),
    [isAssistant, location.search],
  );

  const navItems = [
    { to: '/workspaces', label: 'Рабочие пространства', Icon: BusinessOutlined, testId: 'nav-workspaces' },
    { to: '/assistant', label: 'Ассистент', Icon: AutoAwesomeOutlined, testId: 'nav-assistant' },
    ...(isAdmin ? [
      { to: '/admin', label: 'Администрирование', Icon: SettingsOutlined, testId: 'nav-admin' },
      { to: '/reports', label: 'Отчёты', Icon: AssessmentOutlined, testId: 'nav-reports' },
    ] : []),
  ];

  return (
    <Box sx={{ display: 'flex', height: '100vh', minWidth: 0, bgcolor: 'background.default' }}>
      <Box
        component="aside"
        aria-label="Основная навигация"
        sx={{
          display: 'flex',
          flexDirection: 'column',
          width: { xs: 60, sm: 248 },
          flexShrink: 0,
          bgcolor: 'background.paper',
          borderRight: '1px solid',
          borderColor: 'divider',
          minHeight: 0,
        }}
      >
        <Box component="header" sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: { xs: 1.5, sm: 2 }, py: 2, minHeight: 56 }}>
          <DescriptionOutlined sx={{ color: 'primary.main', flexShrink: 0 }} />
          <Typography variant="h3" component="div" sx={{ display: { xs: 'none', sm: 'block' }, letterSpacing: 0.1 }} data-testid="app-title">
            VersaDoc
          </Typography>
        </Box>

        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 1, pb: 1, scrollbarWidth: 'none', msOverflowStyle: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
          <List dense disablePadding aria-label="Разделы">
            {canRead && (
              <>
                <ListItemButton
                  onClick={() => setCatalogExpanded((expanded) => !expanded)}
                  aria-expanded={catalogExpanded}
                  aria-controls="catalog-documents"
                  data-testid="nav-catalog"
                  sx={navSx}
                >
                  <ListItemIcon sx={{ minWidth: { xs: 32, sm: 36 }, color: 'inherit' }}>
                    <DescriptionOutlined fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary="Каталог"
                    sx={{ display: { xs: 'none', sm: 'block' } }}
                    slotProps={{ primary: { noWrap: true, sx: { fontSize: 14 } } }}
                  />
                  {!compact && (catalogExpanded ? <ExpandLess fontSize="small" /> : <ExpandMore fontSize="small" />)}
                </ListItemButton>
                <Collapse in={catalogExpanded} timeout="auto" unmountOnExit>
                  <List id="catalog-documents" dense disablePadding aria-label="Документы каталога" sx={{ pl: { xs: 0, sm: 1.5 } }}>
                    <ErrorAlert error={documents.error} testId="catalog-documents-error" />
                    {(documents.data?.items ?? []).map((document) => (
                      <Tooltip key={document.documentId} title={document.title} placement="right" disableHoverListener={!compact}>
                        <ListItemButton
                          component={RouterLink}
                          to={`/documents/${document.documentId}`}
                          aria-current={location.pathname === '/workspace' && activeDocumentId === String(document.documentId) ? 'page' : undefined}
                          aria-label={document.title}
                          data-testid={`catalog-document-${document.documentId}`}
                          sx={{ ...navSx, minHeight: 36, py: 0.5 }}
                        >
                          <ListItemIcon sx={{ minWidth: { xs: 32, sm: 36 }, color: 'text.secondary' }}>
                            <DescriptionOutlined sx={{ fontSize: 15 }} />
                          </ListItemIcon>
                          <ListItemText
                            primary={document.title}
                            secondary={document.workspace}
                            sx={{ display: { xs: 'none', sm: 'block' }, minWidth: 0 }}
                            slotProps={{ primary: { noWrap: true, sx: { fontSize: 13 } }, secondary: { noWrap: true, sx: { fontSize: 11 } } }}
                          />
                        </ListItemButton>
                      </Tooltip>
                    ))}
                    {!documents.loading && !documents.error && (documents.data?.items.length ?? 0) === 0 && (
                      <Typography variant="caption" sx={{ display: { xs: 'none', sm: 'block' }, px: 1.5, py: 1, color: 'text.secondary' }}>
                        Нет доступных документов
                      </Typography>
                    )}
                  </List>
                </Collapse>
              </>
            )}
            {navItems.map(({ to, label, Icon, testId }) => (
              <Tooltip key={to} title={label} placement="right" disableHoverListener={!compact}>
                <ListItemButton
                  component={NavLink}
                  to={to}
                  aria-label={label}
                  data-testid={testId}
                  sx={navSx}
                >
                  <ListItemIcon sx={{ minWidth: { xs: 32, sm: 36 }, color: 'inherit' }}>
                    <Icon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary={label}
                    sx={{ display: { xs: 'none', sm: 'block' } }}
                    slotProps={{ primary: { noWrap: true, sx: { fontSize: 14 } } }}
                  />
                </ListItemButton>
              </Tooltip>
            ))}
          </List>

          {isAssistant && (
            <Box sx={{ mt: 2 }}>
              <ErrorAlert error={sessions.error} testId="sessions-error" />
              <Box sx={{ display: 'flex', alignItems: 'center', px: { xs: 0, sm: 1 }, mb: 0.75 }}>
                <Typography variant="overline" noWrap sx={{ display: { xs: 'none', sm: 'block' }, flex: 1, minWidth: 0, color: 'text.secondary', letterSpacing: '0.04em' }}>
                  Чаты
                </Typography>
                <Tooltip title="Добавить чат" placement="right">
                  <ListItemButton
                    component={RouterLink}
                    to="/assistant"
                    aria-label="Добавить чат"
                    aria-current={activeSessionId ? undefined : 'page'}
                    data-testid="new-chat-btn"
                    sx={{ ...navSx, minHeight: 34, width: 'auto', minWidth: { xs: 36, sm: 'auto' }, justifyContent: 'center', gap: 0.75, px: { xs: 0, sm: 1 } }}
                  >
                    <AddCommentOutlined fontSize="small" />
                    <ListItemText primary="Добавить чат" sx={{ display: { xs: 'none', sm: 'block' }, flex: 'initial' }} slotProps={{ primary: { noWrap: true, sx: { fontSize: 12 } } }} />
                  </ListItemButton>
                </Tooltip>
              </Box>
              <List dense disablePadding aria-label="История диалогов">
                {(sessions.data ?? []).map((session) => (
                  <Tooltip key={session.sessionId} title={displayChatText(session.firstQuestion)} placement="right" disableHoverListener={!compact}>
                    <ListItemButton
                      component={RouterLink}
                      to={`/assistant?sessionId=${session.sessionId}`}
                      aria-current={activeSessionId === String(session.sessionId) ? 'page' : undefined}
                      aria-label={displayChatText(session.firstQuestion)}
                      data-testid={`session-${session.sessionId}`}
                      sx={{
                        ...navSx,
                        minHeight: 36,
                        py: 0.5,
                      }}
                    >
                      <ListItemIcon sx={{ minWidth: { xs: 32, sm: 36 }, color: 'text.secondary' }}>
                        <DescriptionOutlined sx={{ fontSize: 15 }} />
                      </ListItemIcon>
                      <ListItemText
                        primary={displayChatText(session.firstQuestion)}
                        sx={{ display: { xs: 'none', sm: 'block' } }}
                        slotProps={{ primary: { noWrap: true, sx: { fontSize: 13 } } }}
                      />
                    </ListItemButton>
                  </Tooltip>
                ))}
              </List>
            </Box>
          )}
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, p: { xs: 1, sm: 1.5 }, borderTop: '1px solid', borderColor: 'divider' }}>
          <Tooltip title={user?.fullName ?? ''} placement="right">
            <Avatar sx={{ width: 28, height: 28, flexShrink: 0, fontSize: 13, bgcolor: '#303030', color: 'text.primary' }}>
              {user?.fullName?.trim().charAt(0).toUpperCase()}
            </Avatar>
          </Tooltip>
          <Typography variant="body2" noWrap sx={{ display: { xs: 'none', sm: 'block' }, flex: 1, minWidth: 0 }}>
            {user?.fullName}
          </Typography>
          <Tooltip title="Выйти" placement="right">
            <ListItemButton
              onClick={() => {
                logout();
                navigate('/login');
              }}
              aria-label="Выйти"
              data-testid="nav-logout"
              sx={{ ...navSx, minHeight: 36, width: 36, justifyContent: 'center', px: 0 }}
            >
              <LogoutIcon fontSize="small" />
            </ListItemButton>
          </Tooltip>
        </Box>
      </Box>

      <Box component="main" id="main-content" tabIndex={-1} sx={{ display: 'flex', flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden', outline: 'none' }}>
        <Outlet />
      </Box>
    </Box>
  );
}
