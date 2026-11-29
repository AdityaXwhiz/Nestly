import { useEffect, useRef, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Header } from './Header.jsx';
import { Footer } from './Footer.jsx';
import { BottomTabBar } from './BottomTabBar.jsx';
import { AuthModal } from '../auth/AuthModal.jsx';
import { EventPlanDrawer } from '../event-plan/EventPlanDrawer.jsx';

export function Layout() {
  const sentinelRef = useRef(null);
  const [isScrolled, setIsScrolled] = useState(false);

  // Use IntersectionObserver (no scroll event listener) for sticky compact header collapse (Change #8)
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof window === 'undefined' || typeof window.IntersectionObserver !== 'function') {
      return undefined;
    }

    const observer = new window.IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setIsScrolled(!entry.isIntersecting);
      },
      { threshold: 0 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <div
        ref={sentinelRef}
        aria-hidden="true"
        style={{ position: 'absolute', top: 0, left: 0, width: 1, height: 140, pointerEvents: 'none' }}
      />

      <Header isScrolled={isScrolled} />

      <main id="main-content" style={{ flex: 1, minHeight: '100vh' }}>
        <Outlet />
      </main>

      <Footer />
      <BottomTabBar />
      <AuthModal />
      <EventPlanDrawer />
    </div>
  );
}
