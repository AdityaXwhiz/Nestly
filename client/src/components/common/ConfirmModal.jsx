import { useEffect, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Button } from './Button.jsx';

/**
 * Reusable confirmation dialog for destructive or moderated actions.
 * Supports an optional mandatory reason input (minLength >= 3) for audit-logged admin actions.
 */
export function ConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  title = 'Confirm action',
  description = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  confirmVariant = 'danger',
  requireReason = false,
  reasonLabel = 'Reason (recorded in audit log)',
  reasonPlaceholder = 'Enter a short reason (at least 3 characters)...',
  loading = false,
  error = '',
}) {
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setReason('');
      setLocalError('');
    }
  }, [isOpen]);

  const handleConfirm = async () => {
    if (requireReason && reason.trim().length < 3) {
      setLocalError('Please provide a reason of at least 3 characters.');
      return;
    }
    setLocalError('');
    await onConfirm?.(requireReason ? reason.trim() : undefined);
  };

  const displayError = error || localError;

  return (
    <Modal
      isOpen={isOpen}
      onClose={loading ? undefined : onClose}
      title={title}
      titleId="confirm-modal-title"
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={confirmVariant} onClick={handleConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {description && (
        <p style={{ margin: '0 0 1rem', fontSize: 'var(--font-size-sm)', color: 'var(--color-ink-muted)', lineHeight: 1.55 }}>
          {description}
        </p>
      )}

      {requireReason && (
        <div className="auth-field" style={{ marginBottom: displayError ? '0.75rem' : 0 }}>
          <label htmlFor="confirm-modal-reason" className="auth-label">
            {reasonLabel}
          </label>
          <textarea
            id="confirm-modal-reason"
            rows={3}
            className="auth-input"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (localError) setLocalError('');
            }}
            placeholder={reasonPlaceholder}
            disabled={loading}
          />
        </div>
      )}

      {displayError && (
        <div className="auth-banner auth-banner-error" role="alert" style={{ marginTop: '0.5rem' }}>
          {displayError}
        </div>
      )}
    </Modal>
  );
}
