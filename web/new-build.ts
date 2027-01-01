import { useEffect, useState } from 'react';
import { serverReachable } from './connection';
import { pageLeaving } from './leaving';
import { onPageReturn } from './page-return';
import { useSignInProblem } from './sign-in/problem';

/** The least time between two looks at the index page, counted from when the page loaded. */
export const BUILD_CHECK_MS = 60_000;

/** How long with no key, pointer or scroll before a page with a newer build waiting reloads by itself. */
export const IDLE_MS = 10 * 60_000;

/*
 * Which build of the client a page is, told by its entry script. Vite names the built entry after a hash of what it
 * holds, so a deploy that changes the client changes the name, and one that changes only the server does not. The dev
 * server serves its sources rather than a built entry, so there a page has no build and never sees a newer one.
 */
const BUILT_ENTRY = /<script\b[^>]*\btype="module"[^>]*\bsrc="(\/assets\/[^"]+\.js)"/;

/** The built entry an index page names, or null when it names none. */
export function builtEntry(html: string): string | null {
  return BUILT_ENTRY.exec(html)?.[1] ?? null;
}

/** The built entry this page is running, read from its own script tag. */
export function runningEntry(doc: Document = document): string | null {
  for (const script of doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')) {
    const path = new URL(script.src, doc.baseURI).pathname;
    if (path.startsWith('/assets/') && path.endsWith('.js')) return path;
  }
  return null;
}

/** Whether the index page now names a different build than the one running. Both must be built ones. */
export function isNewBuild(running: string | null, served: string | null): boolean {
  return running !== null && served !== null && running !== served;
}

/** The built entry the index page names now, asked past every cache. Throws when the server cannot be reached. */
export async function servedEntry(signal?: AbortSignal): Promise<string | null> {
  const res = await fetch('/', { cache: 'no-store', signal });
  return res.ok ? builtEntry(await res.text()) : null;
}

/** The looks of every page using useNewBuild, for lookForNewBuild. */
const lookNow = new Set<() => void>();

/**
 * What this page knows of a newer build: whether a look has found one, how many looks have started, which of
 * them is the newest that ended, whether that one got the app's index page back, how many holds the app has in place, and
 * the functions it gave to be asked whether it holds.
 */
const waiting = { found: false, looks: 0, ended: 0, answered: true, holds: 0, asked: new Set<{ held: () => boolean }>() };

/** Forgets a newer build found and every hold, as a fresh page starts: for the kit's own tests. */
export function forgetNewBuild() {
  waiting.found = false;
  waiting.answered = true;
  waiting.holds = 0;
  waiting.asked.clear();
}

/**
 * Holds back every load of a newer build the kit starts by itself (on a move, while hidden, when idle, after a crash or
 * screen code that failed to load) until the returned function lets it go, which may be called more than once. For
 * something the app keeps across screens that a load would lose: a recording running, typing not yet saved, a draft in a
 * panel that stays put. The person's own Update or Reload is never held.
 *
 * Given `held`, it holds only when that answers true, asked at the moment the kit would load or the Mac app restart, for
 * what sends no event to hear: whether the drafts in sessionStorage are saved, say. It is asked last, once nothing else
 * the page knows of stands in the way, so a false answer is the app's last call before the page goes, where it also puts
 * away what it wants back, such as how far the page is scrolled. The page may still stay, when another such function
 * answers true or the person comes back at that moment, and is then asked again later. One that throws holds.
 */
export function holdNewBuild(held?: () => boolean): () => void {
  if (held) {
    const asked = { held };
    waiting.asked.add(asked);
    return () => void waiting.asked.delete(asked);
  }
  return holdUntilLetGo();
}

function holdUntilLetGo(): () => void {
  waiting.holds += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    waiting.holds -= 1;
  };
}

/** Whether a hold that lasts until it is let go is in place. */
export function holdInPlace(): boolean {
  return waiting.holds > 0;
}

/** Whether a function the app gave `holdNewBuild` says it holds now. Asked after every other check, as its comment says. */
export function appSaysHeld(): boolean {
  for (const asked of waiting.asked) {
    try {
      if (asked.held()) return true;
    } catch (error) {
      console.error('[app-kit] a function given to holdNewBuild threw, so the page stays as it is', error);
      return true;
    }
  }
  return false;
}

/**
 * Whether a page load would lose the page to an error page, as far as is known without waiting to ask: the browser has no
 * network, or the server did not answer the page's last request or its last look for a newer build. After such a look it
 * looks again, so the next time it is asked it knows whether the server is back.
 */
function offline(): boolean {
  if (!navigator.onLine || !serverReachable()) return true;
  if (waiting.answered) return false;
  lookForNewBuild();
  return true;
}

/**
 * Loads a newer build at a move to another screen, a moment the person chose to leave the one they were on. The app
 * calls it right after its navigate has pushed the new history entry, for each move it counts as a safe moment, and
 * draws the new screen in place only when it returns false. With a newer build found, no hold in place and a connection,
 * the page reloads at the entry just pushed, so the new build opens at that address with the state the app gave it, and
 * it returns true. With no connection the newer build waits for a move once it is back. Text in the fields does not hold
 * it, unlike the reload while hidden: an in-place move throws the screen being left away too. Never called on Back or
 * Forward, which keep their place.
 */
export function loadWaitingBuild(): boolean {
  if (!waiting.found) return false;
  const path = window.location.pathname + window.location.search;
  const heldByApp = () => {
    console.info(`[app-kit] a newer build waits, held by the app: moving to ${path} in place`);
    return false;
  };
  if (holdInPlace()) return heldByApp();
  if (offline()) {
    console.info(`[app-kit] a newer build waits, offline: moving to ${path} in place`);
    return false;
  }
  if (appSaysHeld()) return heldByApp();
  console.info(`[app-kit] moved to ${path} with a newer build waiting: loading it`);
  window.location.reload();
  return true;
}

/** Looks for a newer build at once, without the minute's wait, as a pull to refresh asks. */
export function lookForNewBuild() {
  for (const look of lookNow) look();
}

/**
 * Whether a newer build of the client has been deployed since this page loaded. It looks when the page comes back in
 * front, a minute or more after it last looked, and never on a timer, so the line it brings never appears while the
 * page is being used. A pull to refresh also looks, at once, through lookForNewBuild. Once one is waiting, the page
 * loads it by itself where nobody loses anything, unless `reloadsItself` is false: for an app whose view holds
 * something only in memory that a reload would lose, so only the person's Reload loads it. The app's navigate loads it
 * at a move to another screen through loadWaitingBuild, and holdNewBuild holds back every load the kit starts itself.
 * False while the sign-in gate's own line stands where an update line does.
 */
export function useNewBuild({ reloadsItself = true }: { reloadsItself?: boolean } = {}): boolean {
  const [newBuild, setNewBuild] = useState(false);
  const signInProblem = useSignInProblem();

  useEffect(() => {
    const running = runningEntry();
    if (!running) return;
    let lastLook = Date.now();
    const look = (now = false) => {
      if (!now && Date.now() - lastLook < BUILD_CHECK_MS) return;
      lastLook = Date.now();
      const started = ++waiting.looks;
      // A look that ends after a newer one has ended says nothing of the connection now.
      const answered = (yes: boolean) => {
        if (started < waiting.ended) return;
        waiting.ended = started;
        waiting.answered = yes;
      };
      servedEntry()
        .then((served) => {
          answered(served !== null);
          if (!isNewBuild(running, served)) return;
          waiting.found = true;
          setNewBuild(true);
        })
        // Offline, or the server is mid-deploy: the next return looks again.
        .catch(() => answered(false));
    };
    const atOnce = () => look(true);
    lookNow.add(atOnce);
    const stop = onPageReturn(() => look());
    const stopWatching = watchChoices();
    return () => {
      lookNow.delete(atOnce);
      stop();
      stopWatching();
    };
  }, []);

  useReloadWhileAway(newBuild && reloadsItself);
  return newBuild && !signInProblem;
}

/**
 * The copy MUI's multi-line field keeps of itself to measure its height with, out of the person's sight and reach. It
 * holds the placeholder or a letter while the field itself is empty.
 */
const MEASURING_COPY = 'textarea[aria-hidden="true"][readonly][tabindex="-1"]';

/** Fields a person types into: every input but those that are clicked or chosen, every textarea but a measuring copy, and editable text. */
const NOT_TYPED = ['checkbox', 'radio', 'hidden', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color'];
const TEXT_FIELDS = `textarea:not(${MEASURING_COPY}), input${NOT_TYPED.map((t) => `:not([type="${t}"])`).join('')}, [contenteditable="true"]`;

/**
 * The input MUI's Select keeps beside its menu, out of the person's sight and reach. It always holds the value chosen, so
 * it is a choice, never text typed.
 */
const MENU_VALUE = 'input[aria-hidden="true"]';
const MENU_VALUES = `[aria-haspopup="listbox"] + ${MENU_VALUE}`;
/** The same input of each menu the person is at: the one with the keyboard, and the open one. */
const MENUS_IN_USE = `[aria-haspopup="listbox"]:focus + ${MENU_VALUE}, [aria-haspopup="listbox"][aria-expanded="true"] + ${MENU_VALUE}`;

/** Controls a person chooses with, whose state no attribute shows once React controls them. */
const CHOICES = `select, input[type="checkbox"], input[type="radio"], ${MENU_VALUES}`;

/**
 * The choices the person has changed since the page loaded. Whether a change was saved cannot be told from the page,
 * so a changed choice still on the page holds back the reload until the person reloads with the line's Reload.
 */
const changedChoices = new WeakSet<EventTarget>();
const noteChoice = (event: Event) => {
  if (event.target instanceof Element && event.target.matches(CHOICES)) changedChoices.add(event.target);
};

/**
 * Notes a menu whose value the person's click or key changes. MUI's Select sets it through React, which sends no change
 * event, so it is compared before the press reaches the menu and once React has drawn what the press did. A finger's tap
 * ends in a click too. Chromium holds timers back until it has drawn the press, so unsavedInput compares as well.
 */
const menuPresses = new Set<() => void>();
function noteMenuPress(doc: Document) {
  for (const input of doc.querySelectorAll<HTMLInputElement>(MENUS_IN_USE)) {
    const before = input.value;
    const compare = () => {
      if (input.value !== before) changedChoices.add(input);
    };
    menuPresses.add(compare);
    setTimeout(() => {
      compare();
      menuPresses.delete(compare);
    });
  }
}
const MENU_PRESSES = ['click', 'keydown'];

/** Notes each choice the person changes on the page, from now until the returned function stops it. */
export function watchChoices(doc: Document = document): () => void {
  doc.addEventListener('change', noteChoice, true);
  const press = () => noteMenuPress(doc);
  for (const name of MENU_PRESSES) doc.addEventListener(name, press, true);
  return () => {
    doc.removeEventListener('change', noteChoice, true);
    for (const name of MENU_PRESSES) doc.removeEventListener(name, press, true);
  };
}

/** Marks a field, or anything around it, whose words and choices the app keeps elsewhere, so a reload loses none of them. */
const KEPT_ELSEWHERE = '[data-kept-elsewhere]:not([data-kept-elsewhere="false"])';

/**
 * Whether the page holds something the person entered that a reload would lose: text in a field, or a choice they
 * changed. A field the app saves as it is typed in, or fills with a value already saved, is left out with
 * `data-kept-elsewhere` on it or on anything around it.
 */
export function unsavedInput(doc: Document = document): boolean {
  for (const field of doc.querySelectorAll<HTMLElement>(TEXT_FIELDS)) {
    if (field.matches(MENU_VALUES) || field.closest(KEPT_ELSEWHERE)) continue;
    const text = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : field.textContent;
    if (text && text.trim()) return true;
  }
  for (const compare of menuPresses) compare();
  for (const choice of doc.querySelectorAll(CHOICES)) if (changedChoices.has(choice) && !choice.closest(KEPT_ELSEWHERE)) return true;
  return false;
}

/**
 * Once a newer build is waiting, the page loads it by itself only where nobody loses anything: as soon as it is
 * hidden, or after IDLE_MS with nothing touched, and either way only with nothing entered (unsavedInput), no hold in
 * place (holdNewBuild), a connection (offline) and the page not being left for another (pageLeaving). Otherwise a move to
 * another screen (loadWaitingBuild) or the line's Reload is the way.
 */
function useReloadWhileAway(newBuild: boolean) {
  useEffect(() => {
    if (!newBuild) return;
    const reload = () => window.location.reload();
    const safe = () => !holdInPlace() && !unsavedInput() && !pageLeaving() && !offline() && !appSaysHeld();
    const hidden = () => {
      if (document.visibilityState === 'hidden' && safe()) reload();
    };
    let idle: ReturnType<typeof setTimeout>;
    const wait = () => {
      clearTimeout(idle);
      idle = setTimeout(() => {
        if (safe()) reload();
        else wait();
      }, IDLE_MS);
    };
    const touched = ['keydown', 'pointerdown', 'wheel', 'touchstart'];
    hidden();
    wait();
    document.addEventListener('visibilitychange', hidden);
    for (const name of touched) window.addEventListener(name, wait, { passive: true });
    return () => {
      clearTimeout(idle);
      document.removeEventListener('visibilitychange', hidden);
      for (const name of touched) window.removeEventListener(name, wait);
    };
  }, [newBuild]);
}
