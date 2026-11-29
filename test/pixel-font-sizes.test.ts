// scripts/kit-features.ts's pixelFontSizes, the apps report's count of font sizes an app sets in pixels, which never
// grow with Text size: read from made-up apps' files in memory, as landedAt hands them over, with every form it counts
// and every one it leaves out.
import { expect, test } from 'bun:test';
import { pixelFontSizes, type Landed } from '../scripts/kit-features.ts';

/** A made-up app holding these files, as an app's landed files read. */
function app(files: Record<string, string>): Landed {
  return { tracked: Object.keys(files), show: (file) => files[file] ?? '', grep: () => [] };
}

test('each form of a size in pixels is counted, in code and in styles', () => {
  const counted = app({
    'client/src/Title.tsx': [
      'const a = { fontSize: 13 };',
      "const b = { fontSize: '12px' };",
      'const c = { fontSize: "11.5px", color: "red" };',
      'const d = { fontSize: `10px` }',
      '<Typography fontSize={15}>',
      '<Box fontSize="14px">',
      "<Box fontSize='9'>",
      "const e = { font: '600 13px/1.4 system-ui' };",
      '',
    ].join('\n'),
    'client/src/styles.css': '.title { font-size: 18px; }\n.note { font: italic 12px Georgia; }\n',
    // A variant's size inside a theme's typography stays in pixels; only the base beside it becomes rem.
    'client/src/theme.ts': 'createTheme({ typography: { fontSize: 14, body1: { fontSize: 13 }, caption: { fontSize: 11 } } });\n',
  });
  expect(pixelFontSizes(counted)).toEqual({ count: 12, most: 'client/src/Title.tsx' });
});

test('zero, rem, a size that follows Text size, a size in a variable and a theme base are not counted', () => {
  const skipped = app({
    'client/src/Quiet.tsx': [
      'const a = { fontSize: 0 };',
      "const b = { fontSize: '0.875rem' };",
      "const c = { fontSize: 'calc(13px * var(--text-scale, 1))' };",
      'const d = { fontSize: size };',
      "const e = { fontSize: theme.typography.pxToRem(13) };",
      "const f = { fontSize: 'inherit' };",
      'const theme = createTheme({ typography: { fontFamily: FACE, fontSize: 14 } });',
      '',
    ].join('\n'),
    'client/src/quiet.css': '.a { font-size: 1rem; }\n.b { font-size: var(--size); }\n.c { font: inherit; }\n',
  });
  expect(pixelFontSizes(skipped)).toEqual({ count: 0, most: null });
});

test('tests, dependencies, dot-folders and built files are not the app it ships', () => {
  const size = '.a { font-size: 13px; }\n';
  const elsewhere = app({
    'client/src/App.test.tsx': 'const a = { fontSize: 13 };\n',
    'e2e/page.ts': 'const a = { fontSize: 13 };\n',
    'node_modules/pkg/style.css': size,
    '.claude/page.css': size,
    'client/dist/assets/index.css': size,
    'build/site.css': size,
    'README.md': 'Set `fontSize: 13`.\n',
  });
  expect(pixelFontSizes(elsewhere)).toEqual({ count: 0, most: null });
});

test('the file named is the one with the most', () => {
  const two = app({
    'a.tsx': 'const x = { fontSize: 13 };\n',
    'b.css': '.a { font-size: 13px; }\n.b { font-size: 14px; }\n',
  });
  expect(pixelFontSizes(two)).toEqual({ count: 3, most: 'b.css' });
});
