import { afterEach, expect, test } from 'bun:test';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { List } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import { AppearanceSetting } from '../web/AppearanceSetting';
import { firstPaintScript, MODE_STORAGE_KEY, SCHEME_ATTRIBUTE } from '../web/first-paint';
import { lookTheme } from '../web/theme';

const SCHEMES = {
  light: { background: '#fff8f0', color: '#2c2420' },
  dark: { background: '#14110f', color: '#efe6dc', dark: true },
};

const realMatchMedia = window.matchMedia;
afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'matchMedia', { value: realMatchMedia, configurable: true });
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute(SCHEME_ATTRIBUTE);
  for (const tag of document.querySelectorAll('meta[name="theme-color"]')) tag.remove();
  window.localStorage.clear();
});

/** A device in light or dark, as MUI and the first frame's script both ask it. */
function deviceIsDark(dark: boolean) {
  const query = { matches: dark, media: '(prefers-color-scheme: dark)', addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} };
  Object.defineProperty(window, 'matchMedia', { value: () => query, configurable: true });
}

function settings() {
  render(
    <ThemeProvider theme={lookTheme()}>
      <List>
        <AppearanceSetting />
      </List>
    </ThemeProvider>,
  );
  return screen.getByRole('combobox', { name: 'Appearance' });
}

/** A task after the change, by which the first frame's script has answered the mark MUI set. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

async function choose(menu: HTMLElement, label: string) {
  fireEvent.mouseDown(menu);
  // The menu's closing transition, and the first frame's script's answer to the mark, inside act.
  await act(async () => {
    fireEvent.click(screen.getByRole('option', { name: label }));
    await settled();
  });
}

test('the row offers the device, Light and Dark, and starts on the device', () => {
  deviceIsDark(false);
  const menu = settings();
  expect(menu.textContent).toBe('Same as the device');
  fireEvent.mouseDown(menu);
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Same as the device', 'Light', 'Dark']);
});

test("choosing Dark on a light device keeps it in MUI's own storage, under the key the first frame reads, and marks the page dark", async () => {
  deviceIsDark(false);
  const menu = settings();
  expect(document.documentElement.getAttribute(SCHEME_ATTRIBUTE)).toBe('light');
  await choose(menu, 'Dark');
  expect(window.localStorage.getItem(MODE_STORAGE_KEY)).toBe('dark');
  expect(document.documentElement.getAttribute(SCHEME_ATTRIBUTE)).toBe('dark');
  expect(menu.textContent).toBe('Dark');
  await choose(menu, 'Same as the device');
  expect(window.localStorage.getItem(MODE_STORAGE_KEY)).toBe('system');
  expect(document.documentElement.getAttribute(SCHEME_ATTRIBUTE)).toBe('light');
});

test('a mode chosen before is what the row and the page start in', () => {
  deviceIsDark(true);
  window.localStorage.setItem(MODE_STORAGE_KEY, 'light');
  expect(settings().textContent).toBe('Light');
  expect(document.documentElement.getAttribute(SCHEME_ATTRIBUTE)).toBe('light');
});

test("with the first frame's script in the head, a choice takes the page's edge, controls and bar along at once", async () => {
  deviceIsDark(false);
  new Function(firstPaintScript({ schemes: SCHEMES }))();
  const root = document.documentElement;
  expect(root.style.getPropertyValue('--page-background')).toBe('#fff8f0');
  await choose(settings(), 'Dark');
  expect({ background: root.style.getPropertyValue('--page-background'), colorScheme: root.style.colorScheme, bar: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') }).toEqual({
    background: '#14110f',
    colorScheme: 'dark',
    bar: '#14110f',
  });
});
