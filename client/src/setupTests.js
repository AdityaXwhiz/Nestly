import '@testing-library/jest-dom';
import { toHaveNoViolations } from 'jest-axe';
import { expect, afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

expect.extend(toHaveNoViolations);

if (typeof window !== 'undefined') {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = (query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }

  if (typeof window.ResizeObserver !== 'function') {
    window.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }

  if (typeof window.IntersectionObserver !== 'function') {
    window.IntersectionObserver = class IntersectionObserver {
      constructor() {}
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }

  // Node 25 exposes a stub localStorage when --localstorage-file is unset; ensure standard Web Storage API in jsdom
  if (!window.localStorage || typeof window.localStorage.getItem !== 'function') {
    const store = new Map();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key) => (store.has(String(key)) ? store.get(String(key)) : null),
        setItem: (key, val) => store.set(String(key), String(val)),
        removeItem: (key) => store.delete(String(key)),
        clear: () => store.clear(),
        key: (index) => Array.from(store.keys())[index] ?? null,
        get length() {
          return store.size;
        },
      },
    });
  }
}

afterEach(() => {
  cleanup();
});
