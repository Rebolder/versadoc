import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { get, hasToken, login as apiLogin, onSessionExpired, restoreTokens, setTokens } from './api/client';
import type { Role, UserInfo } from './api/types';

interface AuthState {
  user: UserInfo | null;
  authReady: boolean;
  /** Причина возврата на экран входа (например, истёк сеанс). */
  notice: string | null;
  isAdmin: boolean;
  /** Есть доступ к каталогу и ассистенту (роль «Читатель» или «Автор»). */
  canRead: boolean;
  hasRole: (workspaceId: number, role: Role) => boolean;
  authorWorkspaces: { workspaceId: number; workspace: string }[];
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  clearNotice: () => void;
  refreshUser: () => Promise<UserInfo>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const logout = useCallback(() => {
    setTokens(null);
    setUser(null);
  }, []);

  useEffect(() => {
    onSessionExpired(() => {
      setUser(null);
      setNotice('Сеанс истёк. Войдите снова.');
    });
    if (!restoreTokens()) {
      setAuthReady(true);
    } else {
      get<UserInfo>('/me')
        .then(setUser)
        .catch(() => {
          if (hasToken()) setNotice('Не удалось восстановить сеанс. Войдите снова.');
        })
        .finally(() => setAuthReady(true));
    }
    return () => onSessionExpired(null);
  }, []);

  const refreshUser = useCallback(async () => {
    const me = await get<UserInfo>('/me');
    setUser(me);
    return me;
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    await apiLogin(email, password);
    try {
      const me = await get<UserInfo>('/me');
      setUser(me);
      setNotice(null);
    } catch (e) {
      setTokens(null);
      throw e;
    }
  }, []);

  const value = useMemo<AuthState>(() => {
    const m = user?.memberships ?? [];
    const has = (r: Role) => m.some((x) => x.roles.includes(r));
    return {
      user,
      authReady,
      notice,
      isAdmin: user?.systemAdmin ?? false,
      canRead: has('READER') || has('AUTHOR'),
      hasRole: (wid, role) => m.some((x) => x.workspaceId === wid && x.roles.includes(role)),
      authorWorkspaces: m
        .filter((x) => x.roles.includes('AUTHOR'))
        .map((x) => ({ workspaceId: x.workspaceId, workspace: x.workspace })),
      login,
      logout,
      clearNotice: () => setNotice(null),
      refreshUser,
    };
  }, [user, authReady, notice, login, logout, refreshUser]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('AuthProvider отсутствует');
  return v;
}
