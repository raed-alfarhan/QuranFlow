import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  plugins: [react()],
  // the one version number: package.json, shown in the app and used by the Android build
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // as in the app (android IsolatedWebViewClient): cross-origin isolated, so WebAssembly can use threads
  server: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' } },
  preview: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' } },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 800,
  },
});
