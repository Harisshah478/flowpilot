import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, getToken, setToken } from './api';

export interface Me {
  _id: string;
  name: string;
  email: string;
  role: 'admin' | 'manager' | 'employee' | 'approver' | 'auditor';
}

interface AuthState {
  user: Me | null;
  org: { _id: string; name: string } | null;
  ai: { llm: string; stt: string; ocr: string } | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: { organizationName: string; name: string; email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  can: (...roles: Me['role'][]) => boolean;
}

const Ctx = createContext<AuthState>(null as any);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [org, setOrg] = useState<AuthState['org']>(null);
  const [ai, setAi] = useState<AuthState['ai']>(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    if (!getToken()) return setLoading(false);
    try {
      const me = await api.get('/auth/me');
      setUser(me.user);
      setOrg(me.organization);
      setAi(me.ai);
    } catch {
      setToken(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  const login = async (email: string, password: string) => {
    const res = await api.post('/auth/login', { email, password });
    setToken(res.token);
    await loadMe();
  };
  const register = async (data: any) => {
    const res = await api.post('/auth/register', data);
    setToken(res.token);
    await loadMe();
  };
  const logout = async () => {
    // revoke the token on the server too, so a copied token stops working
    await api.post('/auth/logout', {}).catch(() => undefined);
    setToken(null);
    setUser(null);
    window.location.href = '/login';
  };
  const can = (...roles: Me['role'][]) => !!user && (user.role === 'admin' || roles.includes(user.role));

  return <Ctx.Provider value={{ user, org, ai, loading, login, register, logout, can }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
