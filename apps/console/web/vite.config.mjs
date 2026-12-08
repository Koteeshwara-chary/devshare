import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * The console's page. Source here, built into ../public, which is what both
 * the local console and the gateway serve and what the npm package ships.
 *
 * Output names are fixed (app.js / app.css) rather than hashed: both servers
 * send them with `cache-control: no-cache`, so hashing buys nothing and fixed
 * names keep the servers' file handling simple.
 */
const here = (relative) => fileURLToPath(new URL(relative, import.meta.url));

const CONSOLE = 'http://127.0.0.1:4040';
const GATEWAY = 'http://localhost:8080';

export default defineConfig({
  root: here('.'),
  base: '/',
  plugins: [react()],
  build: {
    outDir: here('../public'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        entryFileNames: 'app.js',
        chunkFileNames: 'app-[name].js',
        assetFileNames: (asset) => {
          const name = (asset.names && asset.names[0]) || asset.name || '';
          return name.endsWith('.css') ? 'app.css' : '[name][extname]';
        }
      }
    }
  },
  // `npm run dev:web` with a console running: live-reloading page, real API.
  server: {
    proxy: {
      '/api': {
        target: CONSOLE,
        changeOrigin: true,
        // The console only accepts its own origin.
        configure: (proxy) => {
          proxy.on('proxyReq', (request) => request.setHeader('origin', CONSOLE));
        }
      },
      '/__devshare': { target: GATEWAY, changeOrigin: true }
    }
  }
});
