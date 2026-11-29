import { useAuth } from '../../context/AuthContext.jsx';
import { Modal } from '../common/Modal.jsx';
import { AuthForm } from './AuthForm.jsx';

export function AuthModal() {
  const { authModal, closeAuthModal } = useAuth();

  return (
    <Modal
      isOpen={authModal.isOpen}
      onClose={closeAuthModal}
      title="Log in or sign up"
      titleId="nestly-auth-modal-title"
      size="sm"
    >
      <AuthForm
        initialMode={authModal.mode || 'login'}
        initialRole={authModal.defaultRole || 'CUSTOMER'}
        bannerMessage={authModal.message}
        idPrefix="modal-auth"
      />
    </Modal>
  );
}
