import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ExternalLink,
  MessageSquare,
  Send,
  Radio,
} from 'lucide-react';
import { messagesApi } from '../api/messages.js';
import { useRealtime } from '../context/RealtimeContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { Avatar } from '../components/common/Avatar.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import './Messages.css';

const FILTER_OPTIONS = [
  { key: 'ALL', label: 'All' },
  { key: 'PROPERTY', label: 'Venues' },
  { key: 'SERVICE', label: 'Services' },
  { key: 'ORDER', label: 'Bookings' },
];

function formatShortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function Messages() {
  useDocumentTitle('Messages');
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { sseStatus, subscribeEvent, refreshUnreadMessages } = useRealtime();

  const [contextFilter, setContextFilter] = useState('ALL');
  const [activeId, setActiveId] = useState(() => searchParams.get('c') || '');
  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState('');
  const streamEndRef = useRef(null);

  const {
    data: convData,
    isLoading: convLoading,
    isError: convError,
    error: convErrorObj,
    refetch: refetchConvs,
  } = useQuery({
    queryKey: ['messages', 'conversations', contextFilter],
    queryFn: () =>
      messagesApi.listConversations({
        limit: 40,
        contextType: contextFilter === 'ALL' ? null : contextFilter,
      }),
    staleTime: 10_000,
  });

  const conversations = useMemo(() => convData?.conversations || [], [convData?.conversations]);

  // Select conversation from ?c= or default to first conversation on desktop
  useEffect(() => {
    const paramId = searchParams.get('c');
    if (paramId && paramId !== activeId) {
      setActiveId(paramId);
      return;
    }
    if (!activeId && conversations.length > 0 && typeof window !== 'undefined' && window.innerWidth > 900) {
      setActiveId(conversations[0].id);
    }
  }, [searchParams, conversations, activeId]);

  const {
    data: threadData,
    isLoading: threadLoading,
    isError: threadError,
    refetch: refetchThread,
  } = useQuery({
    queryKey: ['messages', 'thread', activeId],
    queryFn: () => messagesApi.listMessages(activeId, { limit: 80 }),
    enabled: Boolean(activeId),
    staleTime: 5_000,
  });

  const activeConversation = useMemo(() => {
    return (
      threadData?.conversation ||
      conversations.find((c) => c.id === activeId) ||
      null
    );
  }, [threadData?.conversation, conversations, activeId]);

  const messages = useMemo(() => threadData?.messages || [], [threadData?.messages]);

  // Real-time SSE updates: instantly append messages arriving on the open thread and mark read
  useEffect(() => {
    return subscribeEvent((eventName, payload) => {
      if (eventName === 'message.new' && payload?.conversation_id === activeId && payload?.message) {
        queryClient.setQueryData(['messages', 'thread', activeId], (prev) => {
          if (!prev) return prev;
          const exists = (prev.messages || []).some((m) => m.id === payload.message.id);
          if (exists) return prev;
          return {
            ...prev,
            messages: [...(prev.messages || []), payload.message],
          };
        });

        if (!payload.message.is_mine) {
          messagesApi
            .markRead(activeId)
            .then(() => refreshUnreadMessages())
            .catch(() => {});
        }
      }
    });
  }, [subscribeEvent, activeId, queryClient, refreshUnreadMessages]);

  // Refresh unread count when thread opens & marks messages read on server
  useEffect(() => {
    if (threadData && typeof threadData.unread_count === 'number') {
      refreshUnreadMessages();
      queryClient.invalidateQueries({ queryKey: ['messages', 'conversations'] });
    }
  }, [threadData, refreshUnreadMessages, queryClient]);

  // Auto-scroll to newest message
  useEffect(() => {
    if (typeof streamEndRef.current?.scrollIntoView === 'function') {
      streamEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, activeId]);

  const sendMutation = useMutation({
    mutationFn: (body) => messagesApi.sendMessage(activeId, body),
    onSuccess: (res) => {
      setDraft('');
      setSendError('');
      queryClient.setQueryData(['messages', 'thread', activeId], (prev) => {
        if (!prev) return prev;
        const exists = (prev.messages || []).some((m) => m.id === res.message.id);
        if (exists) return prev;
        return {
          ...prev,
          messages: [...(prev.messages || []), res.message],
        };
      });
      queryClient.invalidateQueries({ queryKey: ['messages', 'conversations'] });
    },
    onError: (err) => {
      setSendError(err?.message || 'Could not send message right now.');
    },
  });

  const handleSelectConversation = (convId) => {
    setActiveId(convId);
    setSendError('');
    setSearchParams(convId ? { c: convId } : {}, { replace: true });
  };

  const handleSend = (e) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !activeId || sendMutation.isPending) return;
    sendMutation.mutate(trimmed);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend(e);
    }
  };

  return (
    <div className="container messages-page">
      <div className="messages-header">
        <div>
          <h1 className="messages-title">Messages</h1>
          <p className="messages-sub">
            Chat directly with venue hosts and event service providers in real time.
          </p>
        </div>

        <div className="messages-live-pill" role="status" aria-live="polite" data-testid="sse-status-pill">
          <Radio size={13} aria-hidden="true" />
          <span className="messages-live-dot" aria-hidden="true" />
          <span>
            {sseStatus === 'connected'
              ? 'Live updates connected'
              : sseStatus === 'reconnecting'
                ? 'Reconnecting live stream...'
                : 'Messaging ready'}
          </span>
        </div>
      </div>

      {convError && (
        <ErrorMessage
          message={convErrorObj?.message || 'Unable to load your messages.'}
          onRetry={refetchConvs}
        />
      )}

      {!convLoading && conversations.length === 0 && contextFilter === 'ALL' ? (
        <EmptyState
          title="No conversations yet"
          description="Open any venue or event service and click 'Message host' or 'Message provider' to ask questions before you book."
          actionLabel="Explore venues"
          actionTo="/properties"
        />
      ) : (
        <div className={`messages-shell ${activeId ? 'has-active-thread' : ''}`}>
          {/* Left sidebar: Conversation list */}
          <aside className="messages-sidebar" aria-label="Conversations">
            <div className="messages-filter-row" role="group" aria-label="Filter conversations by type">
              {FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className="messages-filter-btn"
                  aria-pressed={contextFilter === opt.key}
                  onClick={() => setContextFilter(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {convLoading ? (
              <div style={{ padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} variant="text" height={60} />
                ))}
              </div>
            ) : conversations.length === 0 ? (
              <div style={{ padding: '1.5rem', textAlign: 'center', fontSize: 'var(--font-size-sm)', color: 'var(--color-ink-muted)' }}>
                No conversations in this category.
              </div>
            ) : (
              <ul className="messages-conv-list">
                {conversations.map((conv) => {
                  const selected = conv.id === activeId;
                  return (
                    <li key={conv.id}>
                      <button
                        type="button"
                        className={`messages-conv-btn ${selected ? 'is-active' : ''}`}
                        onClick={() => handleSelectConversation(conv.id)}
                        data-testid="conversation-row"
                      >
                        <Avatar
                          src={conv.other_participant?.avatar_url}
                          name={conv.other_participant?.display_name}
                          size="md"
                        />
                        <div className="messages-conv-body">
                          <div className="messages-conv-top">
                            <span className="messages-conv-name">
                              {conv.other_participant?.display_name || 'Nestly Member'}
                            </span>
                            <span className="messages-conv-time">
                              {formatShortTime(conv.last_message_at)}
                            </span>
                          </div>
                          <div className="messages-conv-context">
                            {conv.context?.title || conv.subject}
                          </div>
                          <div className="messages-conv-preview-row">
                            <span className="messages-conv-preview">
                              {conv.last_message_preview || 'Start the conversation...'}
                            </span>
                            {conv.unread_count > 0 && (
                              <span
                                className="messages-unread-pill"
                                aria-label={`${conv.unread_count} unread messages`}
                              >
                                {conv.unread_count}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          {/* Right pane: Active conversation thread */}
          <section className="messages-thread" aria-label="Active conversation">
            {!activeId || !activeConversation ? (
              <div className="messages-empty-pane">
                <MessageSquare size={32} color="var(--color-teal)" aria-hidden="true" />
                <p style={{ margin: '0.75rem 0 0', fontWeight: 600, color: 'var(--color-ink)' }}>
                  Select a conversation to read and reply
                </p>
              </div>
            ) : (
              <>
                <header className="messages-thread-head">
                  <div className="messages-thread-head-left">
                    <Button
                      variant="ghost"
                      className="btn-sm messages-mobile-back"
                      onClick={() => handleSelectConversation('')}
                      aria-label="Back to conversations"
                    >
                      <ArrowLeft size={16} aria-hidden="true" />
                    </Button>
                    <Avatar
                      src={activeConversation.other_participant?.avatar_url}
                      name={activeConversation.other_participant?.display_name}
                      size="md"
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 'var(--font-size-md)', color: 'var(--color-ink)' }}>
                        {activeConversation.other_participant?.display_name}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap', marginTop: 2 }}>
                        <Badge variant={activeConversation.context_type === 'SERVICE' ? 'saffron' : 'teal'}>
                          {activeConversation.context_type === 'PROPERTY'
                            ? 'Venue'
                            : activeConversation.context_type === 'SERVICE'
                              ? 'Event service'
                              : 'Order'}
                        </Badge>
                        <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-ink-muted)' }}>
                          {activeConversation.context?.title || activeConversation.subject}
                        </span>
                      </div>
                    </div>
                  </div>

                  {activeConversation.context?.href && (
                    <Link to={activeConversation.context.href} className="btn btn-outline btn-sm">
                      <span>View {activeConversation.context_type.toLowerCase()}</span>
                      <ExternalLink size={13} aria-hidden="true" />
                    </Link>
                  )}
                </header>

                <div
                  className="messages-stream"
                  role="log"
                  aria-live="polite"
                  aria-label="Chat messages"
                  data-testid="messages-stream"
                >
                  {threadLoading ? (
                    <Skeleton variant="text" height={120} />
                  ) : threadError ? (
                    <ErrorMessage
                      message="Could not load messages for this conversation."
                      onRetry={refetchThread}
                    />
                  ) : (
                    messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`message-bubble-wrap ${msg.is_mine ? 'is-mine' : 'is-theirs'}`}
                        data-testid="chat-message"
                      >
                        <div className="message-bubble">{msg.body}</div>
                        <div className="message-meta">
                          {msg.is_mine ? 'You' : msg.sender_name} · {formatShortTime(msg.created_at)}
                        </div>
                      </div>
                    ))
                  )}
                  <div ref={streamEndRef} />
                </div>

                <form className="messages-composer" onSubmit={handleSend}>
                  {sendError && (
                    <div role="alert" style={{ color: 'var(--color-danger)', fontSize: 'var(--font-size-xs)', fontWeight: 600 }}>
                      {sendError}
                    </div>
                  )}
                  <div className="messages-composer-row">
                    <label htmlFor="chat-reply-input" className="sr-only">
                      Write a reply
                    </label>
                    <textarea
                      id="chat-reply-input"
                      className="messages-composer-input"
                      rows={2}
                      maxLength={2000}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={handleKeyDown}
                      placeholder={`Reply to ${activeConversation.other_participant?.first_name || 'host'}... (Press Enter to send)`}
                    />
                    <Button
                      type="submit"
                      variant="teal"
                      disabled={!draft.trim() || sendMutation.isPending}
                    >
                      <Send size={15} aria-hidden="true" />
                      <span>{sendMutation.isPending ? 'Sending...' : 'Send'}</span>
                    </Button>
                  </div>
                </form>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
