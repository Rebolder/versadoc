import type { ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Alert, Box } from '@mui/material';
import { useAuth } from './auth';
import { AppShell } from './components/AppShell';
import { Loading } from './components/common';
import { LoginPage } from './pages/Login';
import { DocumentPage } from './pages/Document';
import { ComparePage } from './pages/Compare';
import { NewVersionPage } from './pages/NewVersion';
import { AssistantPage } from './pages/Assistant';
import { AdminPage } from './pages/Admin';
import { ReportsPage } from './pages/Reports';
import { CatalogPage } from './pages/Catalog';
import { DocumentWorkspacePage } from './pages/DocumentWorkspace';
import { WorkspacesPage } from './pages/Workspaces';

function Guard({ allow, children }: { allow: 'read' | 'admin'; children: ReactNode }) {
  const { user, canRead, isAdmin } = useAuth();
  const loc = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  const ok = allow === 'read' ? canRead : isAdmin;
  if (!ok) {
    return (
      <Box sx={{ p: 3, flex: 1 }}>
        <Alert severity="warning" data-testid="no-access">
          Этот раздел недоступен для вашей роли. Выберите другой раздел в меню слева.
        </Alert>
      </Box>
    );
  }
  return <>{children}</>;
}

function Home() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to="/catalog" replace />;
}

function NoAccess() {
  return (
    <Box sx={{ p: 3, flex: 1 }}>
      <Alert severity="warning" data-testid="no-roles">
        Вам пока не назначены роли в рабочих пространствах. Обратитесь к администратору.
      </Alert>
    </Box>
  );
}

export default function App() {
  const { user, authReady } = useAuth();
  return (
    <HashRouter>
      {!authReady ? (
        <Loading label="Восстанавливаем сеанс…" />
      ) : (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={user ? <AppShell /> : <Navigate to="/login" replace />}>
          <Route path="/" element={<Home />} />
          <Route path="/no-access" element={<NoAccess />} />
          <Route path="/catalog" element={<Guard allow="read"><CatalogPage /></Guard>} />
          <Route path="/workspaces" element={<WorkspacesPage />} />
          <Route path="/workspace" element={<Guard allow="read"><DocumentWorkspacePage /></Guard>} />
          <Route path="/documents/:id" element={<Guard allow="read"><DocumentPage /></Guard>} />
          <Route path="/documents/:id/compare/:fromId/:toId" element={<Guard allow="read"><ComparePage /></Guard>} />
          <Route path="/documents/:id/new-version" element={<Guard allow="read"><NewVersionPage /></Guard>} />
          <Route path="/assistant" element={<Guard allow="read"><AssistantPage /></Guard>} />
          <Route path="/admin" element={<Guard allow="admin"><AdminPage /></Guard>} />
          <Route path="/reports" element={<Guard allow="admin"><ReportsPage /></Guard>} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      )}
    </HashRouter>
  );
}
