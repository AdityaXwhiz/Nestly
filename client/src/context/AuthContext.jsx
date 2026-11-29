import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { authApi } from '../api/auth.js';
import {
  setStoredToken,
  clearStoredToken,
  setOnSessionExpired,
} from '../api/client.js';

const AuthContext = createContext(null);
const AUTH_CHANNEL_NAME = 'nestly_auth_sync';

function createAuthChannel() {
  if (typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function') {
    return null;
  }
  try {
    return new window.BroadcastChannel(AUTH_CHANNEL_NAME);
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(null);
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionExpiredMessage, setSessionExpiredMessage] = useState(null);

  const [authModal, setAuthModal] = useState({
    isOpen: false,
    mode: 'login',
    message: null,
    defaultRole: 'CUSTOMER',
  });
  const pendingActionRef = useRef(null);
  const channelRef = useRef(null);

  const openAuthModal = useCallback(
    ({ mode = 'login', message = null, pendingAction = null, defaultRole = 'CUSTOMER' } = {}) => {
      pendingActionRef.current = typeof pendingAction === 'function' ? pendingAction : null;
      setAuthModal({ isOpen: true, mode, message, defaultRole });
    },
    [],
  );

  const closeAuthModal = useCallback(() => {
    pendingActionRef.current = null;
    setAuthModal((prev) => ({ ...prev, isOpen: false, message: null }));
  }, []);

  const clearLocalSession = useCallback(() => {
    clearStoredToken();
    setToken(null);
    setUser(null);
  }, []);

  const restoreSession = useCallback(async () => {
    const newToken = await authApi.refresh();
    if (!newToken) {
      clearLocalSession();
      return null;
    }
    try {
      const currentUser = await authApi.getMe();
      setToken(newToken);
      setUser(currentUser);
      return currentUser;
    } catch {
      clearLocalSession();
      return null;
    }
  }, [clearLocalSession]);

  // Register BroadcastChannel for cross-tab login & logout sync (Change #1)
  useEffect(() => {
    const channel = createAuthChannel();
    channelRef.current = channel;
    if (!channel) return undefined;

    const onMessage = (event) => {
      const type = event?.data?.type;
      if (type === 'AUTH_LOGOUT') {
        clearLocalSession();
      } else if (type === 'AUTH_LOGIN') {
        restoreSession();
      }
    };

    channel.addEventListener('message', onMessage);
    return () => {
      channel.removeEventListener('message', onMessage);
      channel.close();
      channelRef.current = null;
    };
  }, [clearLocalSession, restoreSession]);

  // Register session expired handler for authenticated 401 after refresh failure
  useEffect(() => {
    setOnSessionExpired(({ message }) => {
      const text = message || 'Your session expired, please log in again.';
      clearLocalSession();
      setSessionExpiredMessage(text);
      setAuthModal({ isOpen: true, mode: 'login', message: text });
    });
    return () => setOnSessionExpired(null);
  }, [clearLocalSession]);

  // On boot: restore session transparently via httpOnly refresh cookie (/auth/refresh)
  useEffect(() => {
    let isMounted = true;

    async function bootstrap() {
      try {
        const newToken = await authApi.refresh();
        if (!isMounted) return;
        if (!newToken) {
          clearLocalSession();
          return;
        }
        const currentUser = await authApi.getMe();
        if (isMounted) {
          setToken(newToken);
          setUser(currentUser);
        }
      } catch {
        if (isMounted) {
          clearLocalSession();
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    bootstrap();

    return () => {
      isMounted = false;
    };
  }, [clearLocalSession]);

  const runPendingActionAndClose = useCallback((signedInUser) => {
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    setAuthModal({ isOpen: false, mode: 'login', message: null });
    if (typeof action === 'function') {
      Promise.resolve().then(() => action(signedInUser));
    }
  }, []);

  const login = useCallback(
    async ({ email, password }) => {
      setSessionExpiredMessage(null);
      const data = await authApi.login({ email, password });
      setStoredToken(data.accessToken);
      setToken(data.accessToken);
      const currentUser = data.user || (await authApi.getMe());
      setUser(currentUser);
      channelRef.current?.postMessage({ type: 'AUTH_LOGIN' });
      runPendingActionAndClose(currentUser);
      return currentUser;
    },
    [runPendingActionAndClose],
  );

  const register = useCallback(
    async ({ full_name, email, password, role }) => {
      setSessionExpiredMessage(null);
      const data = await authApi.register({ full_name, email, password, role });
      if (data.accessToken) {
        setStoredToken(data.accessToken);
        setToken(data.accessToken);
      }
      const currentUser = data.user || (await authApi.getMe());
      setUser(currentUser);
      channelRef.current?.postMessage({ type: 'AUTH_LOGIN' });
      runPendingActionAndClose(currentUser);
      return currentUser;
    },
    [runPendingActionAndClose],
  );

  const logout = useCallback(async () => {
    await authApi.logout();
    clearLocalSession();
    setSessionExpiredMessage(null);
    channelRef.current?.postMessage({ type: 'AUTH_LOGOUT' });
  }, [clearLocalSession]);

  const refreshUser = useCallback(async () => {
    const currentUser = await authApi.getMe();
    setUser(currentUser);
    return currentUser;
  }, []);

  const clearSessionExpired = useCallback(() => {
    setSessionExpiredMessage(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        isLoading,
        isAuthenticated: Boolean(user && token),
        sessionExpiredMessage,
        clearSessionExpired,
        authModal,
        openAuthModal,
        closeAuthModal,
        login,
        register,
        logout,
        refreshUser,
        setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
