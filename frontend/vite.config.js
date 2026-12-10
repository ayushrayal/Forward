import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // The hub runs on this same PC during development; the phone only ever talks to Vite,
  // which forwards /api and /socket.io to the hub. No IP addresses are hardcoded.
  const hubTarget = env.VITE_DEV_HUB_TARGET || 'http://127.0.0.1:4000';
  const port = Number(env.VITE_DEV_PORT || 5173);

  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: true, // listen on all interfaces so an Android phone on the LAN can open it
      port,
      strictPort: true,
      proxy: {
        '/api': { target: hubTarget, changeOrigin: false, xfwd: true },
        '/socket.io': { target: hubTarget, ws: true, changeOrigin: false, xfwd: true },
      },
    },
    preview: {
      host: true,
      port: Number(env.VITE_PREVIEW_PORT || 4173),
      proxy: {
        '/api': { target: hubTarget, changeOrigin: false, xfwd: true },
        '/socket.io': { target: hubTarget, ws: true, changeOrigin: false, xfwd: true },
      },
    },
    build: { target: 'es2022', sourcemap: false },
  };
});
