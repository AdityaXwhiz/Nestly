import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Send, MessageSquare } from 'lucide-react';
import { messagesApi } from '../../api/messages.js';
import { useRealtime } from '../../context/RealtimeContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Modal } from '../common/Modal.jsx';
import { Avatar } from '../common/Avatar.jsx';
import { Button } from '../common/Button.jsx';
import { Badge } from '../common/Badge.jsx';

const QUICK_PROMPTS = {
  PROPERTY: [
    'Can we schedule a 15-minute venue walkthrough this weekend?',
    'What are the outdoor music & lighting curfew timings?',
    'Do you allow external caterers and early morning decor setup?',
  ],
  SERVICE: [
    'Can you share sample menu or portfolio options for our event?',
    'How early does your team arrive for setup before guests?',
    'Can you accommodate custom vegetarian / Jain preferences?',
  ],
  ORDER: [
    'Sharing our event schedule and vendor arrival timings.',
    'Can we confirm gate access & parking details for our guests?',
  ],
};

export function MessageComposerModal({
  isOpen,
  onClose,
  contextType = 'PROPERTY',
  contextId,
  contextTitle,
  counterpartyId = null,
  recipientName = 'Host',
  recipientAvatar = null,
}) {
  const navigate = useNavigate();
  const { refreshUnreadMessages } = useRealtime();
  const { showToast } = useToast();

  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const prompts = QUICK_PROMPTS[contextType] || QUICK_PROMPTS.PROPERTY;

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = body.trim();
    if (!trimmed) {
      setError('Please write a short message first.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await messagesApi.startConversation({
        context_type: contextType,
        context_id: contextId,
        counterparty_id: counterpartyId || undefined,
        initial_message: trimmed,
      });
      await refreshUnreadMessages();
      showToast(`Message sent to ${recipientName}`, { variant: 'success' });
      setBody('');
      onClose?.();
      navigate(`/messages?c=${res.conversation.id}`);
    } catch (err) {
      setError(err?.message || 'Could not send your message right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Message ${recipientName}`}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.7rem',
            padding: '0.75rem',
            borderRadius: 'var(--radius-md)',
            background: 'var(--color-canvas)',
            border: '1px solid var(--color-line)',
          }}
        >
          <Avatar src={recipientAvatar} name={recipientName} size="md" />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 'var(--font-size-sm)', color: 'var(--color-ink)' }}>
              {recipientName}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginTop: 2 }}>
              <Badge variant={contextType === 'SERVICE' ? 'saffron' : 'teal'}>
                <MessageSquare size={11} aria-hidden="true" />
                {contextType === 'PROPERTY'
                  ? 'Venue inquiry'
                  : contextType === 'SERVICE'
                    ? 'Service inquiry'
                    : 'Booked event'}
              </Badge>
              {contextTitle && (
                <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-ink-muted)' }}>
                  {contextTitle}
                </span>
              )}
            </div>
          </div>
        </div>

        <div>
          <div style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--color-ink-muted)', marginBottom: '0.4rem' }}>
            Quick questions
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
            {prompts.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setBody(q);
                  setError('');
                }}
                style={{
                  padding: '0.4rem 0.7rem',
                  borderRadius: 'var(--radius-pill)',
                  border: '1px solid var(--color-line)',
                  background: 'var(--color-surface)',
                  color: 'var(--color-ink)',
                  fontSize: 'var(--font-size-xs)',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <label
            htmlFor="composer-message-body"
            style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--color-ink)' }}
          >
            Your message
          </label>
          <textarea
            id="composer-message-body"
            rows={4}
            maxLength={2000}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              if (error) setError('');
            }}
            placeholder={`Ask ${recipientName} about timing, setup, capacity, or custom requests...`}
            style={{
              width: '100%',
              padding: '0.75rem',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-line)',
              fontFamily: 'inherit',
              fontSize: 'var(--font-size-sm)',
              resize: 'vertical',
            }}
          />

          {error && (
            <div role="alert" style={{ color: 'var(--color-danger)', fontSize: 'var(--font-size-xs)', fontWeight: 600 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
            <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-ink-muted)' }}>
              {body.length} / 2000
            </span>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <Button type="button" variant="outline" className="btn-sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="teal" className="btn-sm" disabled={submitting}>
                <Send size={14} aria-hidden="true" />
                <span>{submitting ? 'Sending...' : 'Send message'}</span>
              </Button>
            </div>
          </div>
        </form>
      </div>
    </Modal>
  );
}
