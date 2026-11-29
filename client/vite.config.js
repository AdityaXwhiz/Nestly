import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(async ({ mode }) => {
  const isDev = mode === 'development';
  const proxyTarget = process.env.VITE_PROXY_TARGET || 'http://localhost:3000';

  // Load demo credentials ONLY in development mode so standalone production Docker
  // builds (context: ./client) never touch ../server and production bundles contain null.
  let devDemoDefine = 'null';
  if (isDev) {
    try {
      const creds = await import('../server/src/infrastructure/seed/demoCredentials.js');
      devDemoDefine = JSON.stringify({
        password: creds.DEMO_PASSWORD,
        accounts: creds.DEMO_PRIMARY_ACCOUNTS,
      });
    } catch {
      devDemoDefine = 'null';
    }
  }

  const proxyConfig = {
    '/api': {
      target: proxyTarget,
      changeOrigin: false,
    },
  };

  return {
    plugins: [react()],
    define: {
      __NESTLY_DEV_DEMO__: devDemoDefine,
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('/leaflet/') || id.includes('/react-leaflet/')) {
              return 'vendor-leaflet';
            }
            if (id.includes('/react-day-picker/') || id.includes('/date-fns/')) {
              return 'vendor-calendar';
            }
            if (id.includes('/@tanstack/')) {
              return 'vendor-query';
            }
            if (id.includes('/lucide-react/')) {
              return 'vendor-icons';
            }
            if (id.includes('/embla-carousel')) {
              return 'vendor-carousel';
            }
            if (
              id.includes('/react-dom/') ||
              id.includes('/react-router') ||
              id.includes('/react/')
            ) {
              return 'vendor-react';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      port: Number(process.env.VITE_PORT || 5173),
      host: true,
      proxy: proxyConfig,
    },
    preview: {
      port: Number(process.env.VITE_PORT || 4173),
      host: true,
      proxy: proxyConfig,
    },
  };
});
