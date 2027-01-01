// The types of vite.js, which is plain JavaScript because an app's vite.config loads it in Node, which refuses
// TypeScript from inside node_modules, where an app has the kit.

export interface OfflineCopyOptions {
  /**
   * The app's addresses that open from the copy when the server does not answer, such as `['/', '/account']`: exact paths,
   * with no query. Each opens the app's one index page, so the server must answer each with it.
   */
  pages: string[];
}

/** The Vite plugin that gives a build the kit's offline worker, for `useOfflineCopy` from `app-kit/web`. */
export function offlineCopy(options: OfflineCopyOptions): {
  name: string;
  configResolved(config: { plugins: readonly { name: string }[] }): void;
  transformIndexHtml(html: string, context: { server?: unknown }): { tag: string; attrs: Record<string, string>; injectTo: 'head' }[] | undefined;
  generateBundle: { order: 'post'; handler(this: { emitFile(file: { type: 'asset'; fileName: string; source: string }): string }, options: unknown, bundle: Record<string, unknown>): void };
};
