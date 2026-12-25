import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  base: './',
  server: { port: 1420, strictPort: true },
  build: {
    rollupOptions: {
      input: {
        index: resolve(root, 'index.html'),
        subjects: resolve(root, 'subjects.html'),
        notes: resolve(root, 'notes.html'),
        diary: resolve(root, 'diary.html')
      }
    }
  }
});
