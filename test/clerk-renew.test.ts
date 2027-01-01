import { describe, expect, test } from 'bun:test';
import {
  CLERK_WORD_AFTER_MS,
  isWebKit,
  LEAVING_KEY,
  pageRenewal,
  readRecord,
  RENEW_AGAIN_AFTER_MS,
  RENEWAL_KEY,
  renewalDue,
  RETRY_AFTER_MS,
  type PageRenewal,
  type RenewalPage,
  type RenewalRecord,
  type RenewingClerk,
} from '../authentication/clerk/renew';

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';
// The Mac app's window, which does not call itself Safari.
const MAC_WINDOW = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const IPHONE_WINDOW = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1';
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EDGE = `${CHROME} Edg/131.0.0.0`;
const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0';

const NOW = Date.UTC(2026, 10, 27, 20, 0);
const DAY = 24 * 60 * 60 * 1000;

test('WebKit is Safari, the Mac and iPhone windows and every iPhone browser, and never Chrome, Edge or Firefox on a computer', () => {
  for (const agent of [SAFARI, MAC_WINDOW, IPHONE_WINDOW, IPHONE_CHROME]) expect(isWebKit(agent)).toBe(true);
  for (const agent of [CHROME, EDGE, FIREFOX]) expect(isWebKit(agent)).toBe(false);
});

describe('when a renewal is due', () => {
  const due = (over: Partial<Parameters<typeof renewalDue>[0]> = {}) =>
    renewalDue({ webkit: true, path: '/', returnTo: null, sessionId: 'sess_1', record: null, eligible: false, now: NOW, ...over });
  const renewed = (at: number, over: Partial<RenewalRecord> = {}): RenewalRecord => ({ sessionId: 'sess_1', renewedAt: at, attemptedAt: at - 1000, ...over });

  test('the first time for each session', () => {
    expect(due()).toBe('the first for this session');
    expect(due({ record: renewed(NOW - DAY, { sessionId: 'sess_0' }) })).toBe('the first for this session');
  });

  test('never off WebKit, signed out, or on the browser page that hands a sign-in to the app', () => {
    expect(due({ webkit: false })).toBeNull();
    expect(due({ sessionId: null })).toBeNull();
    expect(due({ path: '/desktop-sign-in' })).toBeNull();
    expect(due({ path: '/desktop-sign-in/back' })).toBeNull();
    expect(due({ path: '/desktop-sign-in-help' })).toBe('the first for this session');
  });

  test('never on the way back from Google to that page, whose address is still the one Google returned to', () => {
    const asked = `?nonce=${'a1'.repeat(32)}&account=choose`;
    expect(due({ path: '/sso-callback', returnTo: `/desktop-sign-in${asked}` })).toBeNull();
    // An app's own page that names that path, with no window's request in it, still renews.
    expect(due({ path: '/reports', returnTo: '/desktop-sign-in' })).toBe('the first for this session');
    expect(due({ path: '/reports', returnTo: '/desktop-sign-in?nonce=abc' })).toBe('the first for this session');
    // Back from Google in Safari itself, or to an address that only starts the same, it is due as anywhere.
    expect(due({ path: '/sso-callback', returnTo: '/week?day=3' })).toBe('the first for this session');
    expect(due({ path: '/sso-callback', returnTo: `/desktop-sign-in-help${asked}` })).toBe('the first for this session');
  });

  test('again once the last is over six days old', () => {
    expect(due({ record: renewed(NOW - RENEW_AGAIN_AFTER_MS + 60_000) })).toBeNull();
    expect(due({ record: renewed(NOW - RENEW_AGAIN_AFTER_MS - 60_000) })).toBe('the last was over six days ago');
  });

  test("on Clerk's word that its cookie is close to running out, at most once a day", () => {
    expect(due({ eligible: true, record: renewed(NOW - CLERK_WORD_AFTER_MS + 60_000) })).toBeNull();
    expect(due({ eligible: true, record: renewed(NOW - CLERK_WORD_AFTER_MS - 60_000) })).toBe('Clerk says its cookie is close to running out');
  });

  test('a renewal that never came back holds off the next for an hour, so a failing one never loops', () => {
    const unfinished = { sessionId: 'sess_1', renewedAt: 0, attemptedAt: NOW - RETRY_AFTER_MS + 60_000 };
    expect(due({ record: unfinished })).toBeNull();
    // Only for its own session: a session signed in since renews at once.
    expect(due({ record: unfinished, sessionId: 'sess_2' })).toBe('the first for this session');
    expect(due({ record: { ...unfinished, attemptedAt: NOW - RETRY_AFTER_MS - 60_000 } })).toBe('the first for this session');
  });
});

test('a record that is not one reads as none', () => {
  const storage = (value: string | null) => ({ getItem: () => value });
  expect(readRecord(storage(null))).toBeNull();
  expect(readRecord(storage('not json'))).toBeNull();
  expect(readRecord(storage('{"sessionId":3}'))).toBeNull();
  expect(readRecord(storage('{"sessionId":"sess_1","renewedAt":1,"attemptedAt":2}'))).toEqual({ sessionId: 'sess_1', renewedAt: 1, attemptedAt: 2 });
});

/** A page with an address, storage and a clock, which records each load and console line. */
function fakePage(
  href: string,
  {
    userAgent = MAC_WINDOW,
    now = NOW,
    online = true,
    stored = {} as Record<string, string>,
    tab = {} as Record<string, string>,
  } = {},
) {
  const loads: string[] = [];
  const lines: string[] = [];
  const restores: (() => void)[] = [];
  let address = href;
  let clock = now;
  const page: RenewalPage = {
    userAgent,
    storage: { getItem: (key) => stored[key] ?? null, setItem: (key, value) => void (stored[key] = value) },
    tabStorage: {
      getItem: (key) => tab[key] ?? null,
      setItem: (key, value) => void (tab[key] = value),
      removeItem: (key) => void delete tab[key],
    },
    href: () => address,
    online: () => online,
    replace: (to) => void (address = new URL(to, address).toString()),
    assign: (to) => void loads.push(to),
    onRestored: (restored) => void restores.push(restored),
    log: (line) => void lines.push(line),
    now: () => clock,
  };
  /** The browser bringing the page back as it was left, on Back. */
  const restore = () => restores.forEach((restored) => restored());
  return { page, restore, loads, lines, stored, tab, address: () => address, tick: (ms: number) => void (clock += ms) };
}

const touchFor = (href: string) => `https://clerk.app.example.com/v1/client/touch?redirect_url=${encodeURIComponent(href)}`;
/** The address Clerk's renewal sends the page back to, read from the trip's address. */
const returnOf = (touch: string) => new URL(touch).searchParams.get('redirect_url')!;

function fakeClerk(sessionId: string | null, eligible = false, status = 'ready'): RenewingClerk {
  return {
    status,
    session: sessionId ? { id: sessionId } : null,
    client: {
      isEligibleForTouch: () => eligible,
      buildTouchUrl: ({ redirectUrl }) => `https://clerk.app.example.com/v1/client/touch?redirect_url=${encodeURIComponent(redirectUrl.toString())}`,
    },
    buildUrlWithAuth: (to) => to,
  };
}

describe("one page's renewal", () => {
  test('a page that opens signed in holds from its first render, leaves once through the renewal, and comes back renewed', () => {
    const first = fakePage('https://app.example.com/items/3?sort=new#tab=notes');
    const renewal = pageRenewal(first.page);
    const clerk = fakeClerk('sess_1');
    expect(renewal.renewing(clerk, false)).toBe(false);
    expect(renewal.renewing(clerk, true)).toBe(true);
    renewal.decideAtOpen(clerk);
    renewal.decideAtOpen(clerk);
    // Clerk is sent the address without its fragment, which its development instance would put in the path, and with
    // the mark only its return carries.
    expect(first.loads).toEqual([touchFor(`https://app.example.com/items/3?sort=new&app-kit-cookie-renewed=${NOW}`)]);
    expect(JSON.parse(first.tab[LEAVING_KEY]!)).toEqual({ at: NOW, search: '?sort=new', hash: '#tab=notes' });
    expect(renewal.renewing(clerk, true)).toBe(true);
    expect(first.lines.join('\n')).toContain('renewing Clerk\'s cookie with a page load, since WebKit ends it a week after a sign-in otherwise: the first for this session');

    // Back in the same tab: the mark off and the fragment back before anything reads the address, the note taken off.
    const back = fakePage(returnOf(first.loads[0]!), { now: NOW + 800, stored: first.stored, tab: first.tab });
    const again = pageRenewal(back.page);
    expect(back.address()).toBe('https://app.example.com/items/3?sort=new#tab=notes');
    expect(back.tab[LEAVING_KEY]).toBeUndefined();
    expect(back.lines).toEqual(["[app-kit sign-in] back from renewing Clerk's cookie"]);
    expect(JSON.parse(back.stored[RENEWAL_KEY]!)).toEqual({ sessionId: 'sess_1', renewedAt: NOW + 800, attemptedAt: NOW });
    expect(again.renewing(clerk, true)).toBe(false);
    again.decideAtOpen(clerk);
    expect(back.loads).toEqual([]);
  });

  test('the root goes to Clerk as the root, and comes back to it', () => {
    const first = fakePage('https://app.example.com/');
    pageRenewal(first.page).decideAtOpen(fakeClerk('sess_1'));
    expect(first.loads).toEqual([touchFor(`https://app.example.com/?app-kit-cookie-renewed=${NOW}`)]);
    const back = fakePage(returnOf(first.loads[0]!), { tab: first.tab });
    pageRenewal(back.page);
    expect(back.address()).toBe('https://app.example.com/');
  });

  test('a fragment an app routes on goes nowhere near Clerk and comes back byte for byte', () => {
    const first = fakePage('https://app.example.com/notes?q=a%20b+c#/items/3?x=%20y');
    pageRenewal(first.page).decideAtOpen(fakeClerk('sess_1'));
    expect(first.loads).toEqual([touchFor(`https://app.example.com/notes?q=a%20b+c&app-kit-cookie-renewed=${NOW}`)]);
    const back = fakePage(returnOf(first.loads[0]!), { tab: first.tab });
    pageRenewal(back.page);
    expect(back.address()).toBe('https://app.example.com/notes?q=a%20b+c#/items/3?x=%20y');
  });

  test('with either storage refused, nothing renews, since nothing would say it was done', () => {
    const refusing = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} };
    for (const which of ['storage', 'tabStorage'] as const) {
      const { page, loads, lines } = fakePage('https://app.example.com/notes');
      const renewal = pageRenewal({ ...page, [which]: refusing });
      expect(renewal.renewing(fakeClerk('sess_1'), true)).toBe(true);
      renewal.decideAtOpen(fakeClerk('sess_1'));
      expect(loads).toEqual([]);
      expect(renewal.renewing(fakeClerk('sess_1'), true)).toBe(false);
      expect(lines.join('\n')).toContain('not renewing Clerk\'s cookie: this browser refuses the storage');
    }
    const { page, loads } = fakePage('https://app.example.com/notes');
    pageRenewal({ ...page, tabStorage: null }).decideAtOpen(fakeClerk('sess_1'));
    expect(loads).toEqual([]);
  });

  test('a person back by hand after a trip that did not finish counts no renewal, and the hour holds off the next', () => {
    // Back, a reload or the address typed in: each reaches the address as it was, without the mark of Clerk's return.
    for (const after of [2000, 2 * RETRY_AFTER_MS]) {
      const first = fakePage('https://app.example.com/notes#/items/3');
      pageRenewal(first.page).decideAtOpen(fakeClerk('sess_1'));
      expect(first.loads).toHaveLength(1);
      const back = fakePage('https://app.example.com/notes#/items/3', { now: NOW + after, stored: first.stored, tab: first.tab });
      const again = pageRenewal(back.page);
      expect(back.address()).toBe('https://app.example.com/notes#/items/3');
      expect(back.lines.join('\n')).toContain("a renewal of Clerk's cookie did not come back");
      expect(back.tab[LEAVING_KEY]).toBeUndefined();
      expect(JSON.parse(back.stored[RENEWAL_KEY]!)).toEqual({ sessionId: 'sess_1', renewedAt: 0, attemptedAt: NOW });
      expect(again.renewing(fakeClerk('sess_1'), true)).toBe(after > RETRY_AFTER_MS);
      again.decideAtOpen(fakeClerk('sess_1'));
      expect(back.loads).toHaveLength(after > RETRY_AFTER_MS ? 1 : 0);
    }
  });

  test("a mark with no note, as in a link copied from Clerk's return, comes off and counts nothing", () => {
    const { page, address, stored } = fakePage(`https://app.example.com/notes?sort=new&app-kit-cookie-renewed=${NOW}#x`);
    pageRenewal(page);
    expect(address()).toBe('https://app.example.com/notes?sort=new#x');
    expect(stored[RENEWAL_KEY]).toBeUndefined();
  });

  test('a tab note that cannot be taken off counts Clerk\'s return once, and a reload after it nothing, so it never loops', () => {
    const stuck = { getItem: () => JSON.stringify({ at: NOW, search: '', hash: '' }), setItem: () => {}, removeItem: () => { throw new Error('SecurityError'); } };
    const returned = fakePage(`https://app.example.com/notes?app-kit-cookie-renewed=${NOW}`, { now: NOW + 800 });
    expect(pageRenewal({ ...returned.page, tabStorage: stuck }).renewing(fakeClerk('sess_1'), true)).toBe(false);
    expect(returned.address()).toBe('https://app.example.com/notes');
    const reloaded = fakePage('https://app.example.com/notes', { now: NOW + 5000 });
    const renewal = pageRenewal({ ...reloaded.page, tabStorage: stuck, storage: { getItem: () => JSON.stringify({ sessionId: 'sess_1', renewedAt: 0, attemptedAt: NOW }), setItem: () => {} } });
    expect(renewal.renewing(fakeClerk('sess_1'), true)).toBe(false);
    renewal.decideAtOpen(fakeClerk('sess_1'));
    expect(reloaded.loads).toEqual([]);
  });

  for (const [how, leave] of [
    ['as it opened', (renewal: PageRenewal) => renewal.decideAtOpen(fakeClerk('sess_1'))],
    ['after a sign-in handed to the window', (renewal: PageRenewal) => (renewal.signingInByTicket(), renewal.afterSignIn(fakeClerk('sess_1')))],
  ] as const)
    test(`Back to the page that left for a renewal ${how}, which the browser kept as it was, shows the app and renews no more`, () => {
      const { page, restore, loads, lines } = fakePage('https://app.example.com/notes');
      const renewal = pageRenewal(page);
      let drawn = 0;
      renewal.subscribe(() => drawn++);
      leave(renewal);
      expect(renewal.renewing(fakeClerk('sess_1'), true)).toBe(true);
      const before = drawn;
      restore();
      // The gate draws again, with nothing held.
      expect(drawn).toBe(before + 1);
      expect(renewal.renewing(fakeClerk('sess_1'), true)).toBe(false);
      expect(lines.at(-1)).toBe("[app-kit sign-in] back on the page that left to renew Clerk's cookie: showing the app");
      renewal.decideAtOpen(fakeClerk('sess_1'));
      expect(renewal.afterSignIn(fakeClerk('sess_1'))).toBe(false);
      expect(loads).toHaveLength(1);
    });

  test('a page brought back that had not left for a renewal is left as it stands', () => {
    const { page, restore } = fakePage('https://app.example.com/notes');
    const renewal = pageRenewal(page);
    restore();
    expect(renewal.state()).toBe('undecided');
    renewal.signingInByTicket();
    restore();
    expect(renewal.state()).toBe('after-sign-in');
  });

  // Clerk from a copy, its servers out of reach, is degraded with the session from its cookie; the browser calls a Wi-Fi with
  // no internet online, and a device with no network offline.
  for (const [how, online, status] of [
    ['Clerk could not reach its servers', true, 'degraded'],
    ['the browser says it is offline', false, 'ready'],
  ] as const)
    test(`with no connection, as ${how}, a page with a renewal due shows the app and stays, and the next open with one renews`, () => {
      const { page, loads, lines, stored, tab } = fakePage('https://app.example.com/notes', { online });
      const renewal = pageRenewal(page);
      const clerk = fakeClerk('sess_1', false, status);
      expect(renewal.renewing(clerk, true)).toBe(false);
      renewal.decideAtOpen(clerk);
      expect(loads).toEqual([]);
      expect(renewal.renewing(clerk, true)).toBe(false);
      expect(lines).toEqual(["[app-kit sign-in] not renewing Clerk's cookie: there is no connection to Clerk, so the next open with one does"]);
      // Back online on the same page, which the person is using: it stays.
      renewal.decideAtOpen(fakeClerk('sess_1'));
      expect(renewal.renewing(fakeClerk('sess_1'), true)).toBe(false);
      expect(loads).toEqual([]);
      // Nothing was noted as tried, so no hour's hold keeps the next open from renewing.
      const next = fakePage('https://app.example.com/notes', { stored, tab, now: NOW + 1000 });
      pageRenewal(next.page).decideAtOpen(fakeClerk('sess_1'));
      expect(next.loads).toHaveLength(1);
    });

  test('a page that opens signed out never renews, not even after a sign-in in the page', () => {
    const { page, loads } = fakePage('https://app.example.com/');
    const renewal = pageRenewal(page);
    renewal.decideAtOpen(fakeClerk(null));
    expect(renewal.renewing(fakeClerk('sess_1'), true)).toBe(false);
    renewal.decideAtOpen(fakeClerk('sess_1'));
    expect(loads).toEqual([]);
  });

  test('outside WebKit nothing holds and nothing loads', () => {
    const { page, loads } = fakePage('https://app.example.com/', { userAgent: CHROME });
    const renewal = pageRenewal(page);
    expect(renewal.renewing(fakeClerk('sess_1'), true)).toBe(false);
    renewal.decideAtOpen(fakeClerk('sess_1'));
    renewal.signingInByTicket();
    expect(renewal.afterSignIn(fakeClerk('sess_1'))).toBe(false);
    expect(loads).toEqual([]);
  });

  test('a ticket sign-in in the window holds from its start and leaves only once it has finished handing over', () => {
    const { page, loads } = fakePage('https://app.example.com/');
    const renewal = pageRenewal(page);
    renewal.decideAtOpen(fakeClerk(null));
    renewal.signingInByTicket();
    expect(renewal.renewing(fakeClerk('sess_2'), true)).toBe(true);
    expect(loads).toEqual([]);
    expect(renewal.afterSignIn(fakeClerk('sess_2'))).toBe(true);
    expect(loads).toHaveLength(1);
    expect(renewal.afterSignIn(fakeClerk('sess_2'))).toBe(true);
    expect(loads).toHaveLength(1);
  });

  test('a ticket that fails holds nothing up and loads nothing', () => {
    const { page, loads } = fakePage('https://app.example.com/');
    const renewal = pageRenewal(page);
    renewal.decideAtOpen(fakeClerk(null));
    renewal.signingInByTicket();
    renewal.ticketFailed();
    expect(renewal.renewing(fakeClerk(null), true)).toBe(false);
    expect(renewal.afterSignIn(fakeClerk(null))).toBe(false);
    expect(loads).toEqual([]);
  });
});
