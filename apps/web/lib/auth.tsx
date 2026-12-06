'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { loginRequest, logoutRequest, refreshRequest, setAccessToken } from './api';
import type { SessionUser } from './types';

interface AuthContextValue {
  user: SessionUser | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<SessionUser>;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const router = useRouter();

  useEffect(() => {
    let active = true;
    refreshRequest()
      .then((session) => {
        if (active) setUser(session?.user ?? null);
      })
      .catch(() => {
        if (active) {
          setAccessToken(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const session = await loginRequest(email, password);
    setUser(session.user);
    return session.user;
  }, []);

  const logout = useCallback(async () => {
    await logoutRequest();
    setUser(null);
    router.replace('/login');
  }, [router]);

  const can = useCallback(
    (permission: string) => Boolean(user?.permissions?.includes(permission)),
    [user],
  );

  const value = useMemo(
    () => ({ user, isLoading, login, logout, can }),
    [user, isLoading, login, logout, can],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}

export const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Platform administrator',
  PROCUREMENT_OFFICER: 'Procurement officer',
  SUPPLIER: 'Supplier portal',
  WAREHOUSE_OPERATOR: 'Warehouse operator',
  PRODUCTION_PLANNER: 'Production planner',
  QUALITY_INSPECTOR: 'Quality inspector',
  FINANCE_OFFICER: 'Finance officer',
};

export const DEMO_ACCOUNTS = [
  { label: 'Administrator', email: 'admin@supplysphere.local' },
  { label: 'Procurement', email: 'procurement@supplysphere.local' },
  { label: 'Warehouse', email: 'warehouse@supplysphere.local' },
  { label: 'Production', email: 'planner@supplysphere.local' },
  { label: 'Quality', email: 'quality@supplysphere.local' },
  { label: 'Finance', email: 'finance@supplysphere.local' },
  { label: 'Supplier', email: 'supplier@northstar.example' },
];
