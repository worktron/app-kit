import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { act, cleanup, renderHook } from '@testing-library/react';
import { FLOW_SCROLL_KEY, flowScrollProps, useFlowScrolling } from '../web/flow-scrolling';

// The remembered Trackpad or Mouse choice (web/flow-scrolling.tsx): every drawing on the page follows one choice, and
// so does a drawing in another tab. What React Flow does with the props, and Safari's pinch, are held in a real
// Chromium and WebKit by web/e2e/flow-scrolling.e2e.ts.

const ZOOM = { minZoom: 0.25, maxZoom: 3 };

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test('Trackpad is the start: two fingers move the drawing at their own speed, a pinch and Cmd with the wheel zoom', () => {
  const { result } = renderHook(() => useFlowScrolling(ZOOM));
  expect(result.current.mode).toBe('trackpad');
  expect(result.current.props).toEqual({ panOnScroll: true, panOnScrollSpeed: 1, zoomOnScroll: false, zoomOnPinch: true, zoomActivationKeyCode: 'Meta', ...ZOOM });
});

test('Mouse makes the wheel zoom', () => {
  expect(flowScrollProps('mouse', ZOOM)).toMatchObject({ panOnScroll: false, zoomOnScroll: true, zoomOnPinch: true });
});

test('a choice made on one drawing reaches every drawing on the page, and is kept', () => {
  const first = renderHook(() => useFlowScrolling(ZOOM));
  const second = renderHook(() => useFlowScrolling(ZOOM));
  act(() => first.result.current.choose('mouse'));
  expect(first.result.current.mode).toBe('mouse');
  expect(second.result.current.mode).toBe('mouse');
  expect(localStorage.getItem(FLOW_SCROLL_KEY)).toBe('mouse');
  expect(renderHook(() => useFlowScrolling(ZOOM)).result.current.mode).toBe('mouse');
});

test('a choice made in another tab reaches this one', () => {
  const { result } = renderHook(() => useFlowScrolling(ZOOM));
  act(() => {
    // What the browser does here when another tab stores the choice.
    localStorage.setItem(FLOW_SCROLL_KEY, 'mouse');
    window.dispatchEvent(new StorageEvent('storage', { key: FLOW_SCROLL_KEY, newValue: 'mouse' }));
  });
  expect(result.current.mode).toBe('mouse');
});

test('a stored value the kit never wrote reads as the start', () => {
  localStorage.setItem(FLOW_SCROLL_KEY, 'touch');
  expect(renderHook(() => useFlowScrolling(ZOOM)).result.current.mode).toBe('trackpad');
});

// React Flow 13 dropped the store hooks 12 has (useStore, useStoreApi) for useOptionsStore and useReactFlowStoreApi,
// and four of the apps that draw with React Flow are on 12. The kit's tests install 13 only, so the piece is held to
// names both versions export.
test('the piece imports from React Flow only names versions 12 and 13 both export', () => {
  const source = readFileSync(join(import.meta.dir, '../web/flow-scrolling.tsx'), 'utf8');
  const imports = [...source.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+'@xyflow\/react'/g)].flatMap((match) =>
    match[2]!.split(',').map((name) => name.trim()).filter(Boolean),
  );
  expect(imports).toEqual(['useReactFlow']);
  // And nothing else from React Flow, by any other form of import.
  expect(source.match(/from\s+'@xyflow\//g)).toHaveLength(1);
});
