import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { join } from 'path';
import { offlineCopy } from 'app-kit/web/offline/vite';

// A page of an app on the kit's Clerk adapter, built with the App Kit development instance's publishable key, which
// scripts/e2e-clerk.sh reads from 1Password and hands to the build; and the same page kept on the device (offline.html),
// the only one that registers the offline worker.
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), offlineCopy({ pages: ['/'] })],
  build: { outDir: 'dist', emptyOutDir: true, manifest: true, rolldownOptions: { input: ['index.html', 'offline.html'].map((page) => join(import.meta.dirname, page)) } },
  appType: 'spa',
});
