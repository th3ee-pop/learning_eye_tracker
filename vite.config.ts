import { defineConfig } from 'vite';

export default defineConfig({
  // webeyetrack@0.0.2 ships a single CommonJS/UMD webpack bundle with no
  // "module"/"exports" field, so Vite must pre-bundle it for dev.
  optimizeDeps: {
    include: ['webeyetrack', '@tensorflow/tfjs', '@mediapipe/tasks-vision'],
  },
  server: {
    // getUserMedia requires a secure context. localhost counts as secure, so
    // plain http is fine here; testing from another device needs https.
    host: 'localhost',
    port: 5173,
  },
});
