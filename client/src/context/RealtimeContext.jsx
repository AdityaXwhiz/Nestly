import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from './AuthContext.jsx';
import { messagesApi } from '../api/messages.js';
import { connectRealtimeStream } from '../api/realtime.js';

const DEFAULT_REALTIME = {
  sseStatus: 'disconnected',
  unreadMessagesCount: 0,
  refreshUnreadMessages: async () => {},
  subscribeEvent: () => () => {},
};

const RealtimeContext = createContext(DEFAULT_REALTIME);

export function RealtimeProvider({ children }) {
  const { isAuthenticated, user } = useAuth();
  const queryClient = useQueryClient();
  const [sseStatus, setSseStatus] = useState('disconnected');
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const listenersRef = useRef(new Set());

  const refreshUnreadMessages = useCallback(async () => {
    if (!isAuthenticated) {
      setUnreadMessagesCount(0);
      return;
    }
    try {
      const data = await messagesApi.getUnreadCount();
      setUnreadMessagesCount(Number(data?.unread_count || 0));
    } catch {
      // Ignore transient network errors
    }
  }, [isAuthenticated]);

  const subscribeEvent = useCallback((fn) => {
    listenersRef.current.add(fn);
    return () => {
      listenersRef.current.delete(fn);
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !user?.id) {
      setUnreadMessagesCount(0);
      setSseStatus('disconnected');
      return undefined;
    }

    refreshUnreadMessages();

    // Avoid opening persistent streaming sockets inside jsdom unit tests
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) {
      return undefined;
    }

    const disconnect = connectRealtimeStream({
      onStatusChange: (status) => setSseStatus(status),
      onEvent: (eventName, payload) => {
        if (eventName === 'message.new') {
          if (typeof payload?.unread_count === 'number') {
            setUnreadMessagesCount(payload.unread_count);
          }
          queryClient.invalidateQueries({ queryKey: ['messages', 'conversations'] });
          if (payload?.conversation_id) {
            queryClient.invalidateQueries({
              queryKey: ['messages', 'thread', payload.conversation_id],
            });
          }
        } else if (eventName === 'conversation.read') {
          if (typeof payload?.unread_count === 'number') {
            setUnreadMessagesCount(payload.unread_count);
          }
          queryClient.invalidateQueries({ queryKey: ['messages', 'conversations'] });
        } else if (eventName === 'notification.new') {
          queryClient.invalidateQueries({ queryKey: ['notifications'] });
        }

        for (const fn of listenersRef.current) {
          try {
            fn(eventName, payload);
          } catch {
            // Isolate listener errors
          }
        }
      },
    });

    return () => {
      disconnect();
    };
  }, [isAuthenticated, user?.id, queryClient, refreshUnreadMessages]);

  const value = useMemo(
    () => ({
      sseStatus,
      unreadMessagesCount,
      refreshUnreadMessages,
      subscribeEvent,
    }),
    [sseStatus, unreadMessagesCount, refreshUnreadMessages, subscribeEvent],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime() {
  return useContext(RealtimeContext);
}
