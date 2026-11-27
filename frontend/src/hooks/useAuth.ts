import { useState, useEffect, useCallback } from 'react';
import { UserProfile, StorageUsage } from '../types';
import { api, getSessionToken } from '../api';

export function useAuth() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [storage, setStorage] = useState<StorageUsage | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const refreshUser = useCallback(async () => {
    try {
      const [u, s] = await Promise.all([
        api.getMe(),
        api.getStorageUsage()
      ]);
      setUser(u);
      setStorage(s);
      setAuthError(null);
    } catch (err: any) {
      setUser(null);
      setStorage(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = async (email: string, password: string) => {
    setLoading(true);
    setAuthError(null);
    try {
      const res = await api.login({ email, password });
      setUser(res.user);
      const s = await api.getStorageUsage();
      setStorage(s);
      return res;
    } catch (err: any) {
      setAuthError(err.message || 'Login failed');
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const register = async (email: string, password: string) => {
    setLoading(true);
    setAuthError(null);
    try {
      const res = await api.register({ email, password });
      setUser(res.user);
      const s = await api.getStorageUsage();
      setStorage(s);
      return res;
    } catch (err: any) {
      setAuthError(err.message || 'Registration failed');
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
      setStorage(null);
    }
  };

  return {
    user,
    storage,
    loading,
    authError,
    login,
    register,
    logout,
    refreshUser
  };
}
