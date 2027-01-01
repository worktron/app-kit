import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { join } from 'path';
// By the import name, as an app's config takes it, so the build loads it from Node as an app's does.
import { firstPaint } from 'app-kit/web/first-paint';
import { offlineCopy } from 'app-kit/web/offline/vite';
import { pushWorker } from 'app-kit/web/push/vite';

// The offline worker answers for the offline pages alone here, so push.html stays an app that has only notifications.
const offline = offlineCopy({ pages: ['/', '/account'] });

// A small app built on the kit with the stand-in sign-in, which the browser test runs built, as a deploy serves it; the
// same app as a later deploy builds it (newer.html), with its own built entry; a page whose text follows the phone's
// Text Size (text-size.html); the pieces an installed app adds (pieces.html); a page drawn after its fonts
// (fonts.html); a page run as a Tauri app's, with the kit's Tauri page halves (tauri.html); and a settings page in the
// kit's MUI themes (look.html); and an app's bar with the account menu (account-menu.html); and a page whose own wordmark is drawn in the
// first frame's face, never a fallback (wordmark.html); and a page that starts Web Push with the kit's worker (push.html); and an app that opens from its copy with no network, with notifications beside it, and its later deploy (offline.html, offline-newer.html); and a privacy page as the app draws it (privacy-app.html), beside the finished /privacy written after the build (public-pages.tsx); and a conversation whose earlier messages a pull past the top opens (pull-past-top.html); and a live video in the kit's zoom (pinch-zoom.html); and a grocery list on the kit's undo piece (undo.html); and a React Flow drawing on the kit's Trackpad or Mouse switch (flow.html); and a settings page laid out by the layout guideline, for reportLayout (layout.html). Every page's first
// frame follows the system's light or dark setting.
export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    react(),
    firstPaint({
      schemes: { light: { background: '#f4efe6', color: '#2c2420' }, dark: { background: '#14110f', color: '#efe6dc', dark: true } },
      // Only wordmark.html names the family, so only it gets the face and the preload.
      font: { family: 'Figtree First Frame', file: 'figtree-latin-wght-normal.woff2' },
    }),
    // The kit's notification worker at /push-worker.js, for push.html.
    pushWorker(),
    { ...offline, transformIndexHtml: (html, context) => (context.path.startsWith('/offline') ? offline.transformIndexHtml(html, context) : undefined) },
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The record of what Vite built, which serveBuiltPage reads to know which files a browser may keep.
    manifest: true,
    rolldownOptions: {
      input: ['index.html', 'newer.html', 'text-size.html', 'pieces.html', 'fonts.html', 'tauri.html', 'look.html', 'account-menu.html', 'wordmark.html', 'push.html', 'offline.html', 'offline-newer.html', 'privacy-app.html', 'pull-past-top.html', 'pinch-zoom.html', 'undo.html', 'flow.html', 'layout.html'].map((page) => join(import.meta.dirname, page)),
    },
  },
  // Any address is the app, as the app's own server answers them.
  appType: 'spa',
});
