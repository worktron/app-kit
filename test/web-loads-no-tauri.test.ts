import { expect, test } from 'bun:test';
import { existsSync, readFileSync, statSync } from 'fs';
import { dirname, join, resolve } from 'path';

// app-kit/web loads no Tauri package, so a web-only app never pulls one in. The sign-in gate draws the Mac window's
// update line from tauri/window/lines.tsx, which is plain page code (React, MUI and the window's names): this walks every
// file app-kit/web loads, across folders, and holds that none of them imports from @tauri-apps.

const kit = join(import.meta.dir, '..');
const transpiler = new Bun.Transpiler({ loader: 'tsx' });

/** The kit file a relative import names, as the bundler finds it. */
function fileOf(from: string, path: string): string {
  const base = resolve(dirname(from), path);
  const found = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, join(base, 'index.ts'), join(base, 'index.tsx')].find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  if (!found) throw new Error(`${from} imports ${path}, which names no file`);
  return found;
}

test('nothing app-kit/web loads imports a Tauri package, the gate\'s update line included', () => {
  const seen = new Set<string>();
  const tauriImports: string[] = [];
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const { path } of transpiler.scanImports(readFileSync(file, 'utf8'))) {
      if (path.startsWith('@tauri-apps')) tauriImports.push(`${file.slice(kit.length + 1)} imports ${path}`);
      else if (path.startsWith('.')) walk(fileOf(file, path));
    }
  };
  walk(join(kit, 'web/index.ts'));
  // The walk reaches the window's line, so the check covers it.
  expect(seen.has(join(kit, 'tauri/window/lines.tsx'))).toBe(true);
  expect(tauriImports).toEqual([]);
});
