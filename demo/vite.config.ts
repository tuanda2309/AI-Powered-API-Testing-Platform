import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

const root = process.cwd();
const client = path.resolve(root, 'client');
const mockApi = path.resolve(root, 'demo/mock-api.ts');

export default defineConfig({
  root: client,
  plugins: [
    {
      name: 'demo-data',
      enforce: 'pre',
      resolveId(source, importer) {
        if (importer && (source === './api' || source === '../api') &&
            importer.replaceAll('\\', '/').includes('/client/src/')) {
          return mockApi;
        }
      },
    },
    react(),
    tailwindcss(),
  ],
  build: {
    outDir: path.resolve(root, 'demo/dist'),
    emptyOutDir: true,
  },
});
