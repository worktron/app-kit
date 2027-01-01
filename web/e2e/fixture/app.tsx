import { lazy, StrictMode, Suspense, useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  AccountMenu,
  ConnectionLine,
  ErrorBoundary,
  isIphoneApp,
  isTauriApp,
  NavigateProvider,
  NotFound,
  RowLink,
  SignInGate,
  configureConnection,
  holdNewBuild,
  loadWaitingBuild,
  nameApp,
  onPageReturn,
  onReconnect,
  recordSignInScreen,
  reloadOnFailedLoad,
  request,
  savedCopies,
  useAppDrawn,
  useScreenData,
  usePerson,
  useSignIn,
  useTitle,
} from '../..';
import { STAND_IN_CODE, standInSignIn } from '../../../authentication/stand-in';
import { iphoneSignInForGate } from '../../../tauri/iphone-sign-in';
import { DESKTOP_SIGN_IN_PATH, desktopSignInAddress, listenForDesktopSignIn, useDesktopSignInBrowserPage } from '../../../tauri/sign-in';

const SCHEME = 'com.example.fixture';

// Opened with ?sign-up, only ana@example.com has an account and the gate makes one for any other address.
const signUp = new URLSearchParams(window.location.search).has('sign-up');

// Opened with ?open, this tab's gate stays open: the app is drawn signed out, with its own sign-in page at /sign-in.
// Kept for the tab, since the trip to Google comes back to an address without it.
if (new URLSearchParams(window.location.search).has('open')) sessionStorage.setItem('fixture.open', '1');
const open = sessionStorage.getItem('fixture.open') === '1';
// Opened with ?held, the provider stays loading, as a provider's script that never arrives, until the test calls
// window.fixtureFinishLoading.
const held = new URLSearchParams(window.location.search).has('held');

// Opened with ?renews, a sign-in by ticket in this tab is followed by one page load back to the same address, as Clerk's
// renewal of its cookie in a Mac or iPhone window is. Kept for the tab, as the renewal's return comes back with it.
if (new URLSearchParams(window.location.search).has('renews')) sessionStorage.setItem('fixture.renews', '1');
const renewsAfterSignIn = sessionStorage.getItem('fixture.renews') === '1';

// Opened with ?sign-out-fails, the provider refuses every sign-out until the page loads without it.
const signOutFails = new URLSearchParams(window.location.search).has('sign-out-fails') ? 'refused' : undefined;

// Who is signed in lasts across page loads in this tab, as a provider's cookie would.
const provider = standInSignIn({ store: sessionStorage, accounts: signUp ? ['ana@example.com'] : undefined, loaded: !held, renewsAfterSignIn, signOutFails });

/** In the Mac app's window, as the fake shell's `macApp` makes it: Google refuses the window, so the browser signs it in. */
const inMacWindow = () => isTauriApp() && !isIphoneApp();
(window as { fixtureFinishLoading?: () => void }).fixtureFinishLoading = provider.finishLoading;
// A test holds back the loads of a newer build, as an app does while something it keeps across screens runs.
(window as { fixtureHoldNewBuild?: () => () => void }).fixtureHoldNewBuild = holdNewBuild;

const Later = lazy(() => import('./Later'));

const copies = savedCopies('fixture');

/**
 * The open app's own sign-in page, at /sign-in?back=<address>: the sign-in screen, which moves on to `back` once
 * someone is signed in, however they signed in.
 */
function SignInPage({ navigate }: { navigate: (href: string) => void }) {
  const person = usePerson();
  const back = new URLSearchParams(window.location.search).get('back') ?? '/';
  const appDrawn = useAppDrawn();
  useLayoutEffect(() => {
    if (person) navigate(back.startsWith('/') && !back.startsWith('//') ? back : '/');
    else appDrawn();
  }, [person, back, navigate, appDrawn]);
  return person ? null : <SignInScreen />;
}

/** The sign-in screen as a screen of the open app, drawn at once. */
function DrawnSignIn() {
  const appDrawn = useAppDrawn();
  useLayoutEffect(() => appDrawn(), [appDrawn]);
  return <SignInScreen />;
}

function SignInScreen() {
  const signIn = useSignIn();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState<string>();
  const [inBrowser, setInBrowser] = useState(false);
  // In the Mac window, Google goes to the browser, which signs the window in where it is, as an app's own screen does it.
  const google = (account: 'remembered' | 'choose') => {
    if (!inMacWindow()) return void signIn.google(account);
    const named = account === 'remembered' && signIn.lastAccount ? { account: signIn.lastAccount } : null;
    window.open(desktopSignInAddress(account === 'choose' && signIn.lastAccount ? 'choose' : named));
    setInBrowser(true);
    recordSignInScreen('finish-in-browser');
  };
  return (
    <main>
      <h1>Sign in</h1>
      {signIn.notice && <p role="alert">{signIn.notice}</p>}
      {inBrowser && <p role="status">Finish signing in with Google in your browser.</p>}
      {signIn.lastAccount && <button onClick={() => (signIn.lastAccountWith === 'google' ? google('remembered') : void signIn.microsoft('remembered'))}>Continue as {signIn.lastAccount}</button>}
      {signIn.lastAccount && <p>Last signed in with {signIn.lastAccountWith === 'microsoft' ? 'Microsoft' : 'Google'}</p>}
      <button onClick={() => google('choose')}>{signIn.lastAccount ? 'Use a different account' : 'Continue with Google'}</button>
      <button onClick={() => void signIn.microsoft('choose')}>Continue with Microsoft</button>
      {sent ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const outcome = await signIn.checkEmailCode(code, email);
            if (!outcome.ok) setMessage(outcome.message);
          }}
        >
          <label>
            Code <input value={code} autoComplete="one-time-code" inputMode="numeric" onChange={(e) => setCode(e.target.value)} />
          </label>
          <button type="submit">Sign in</button>
        </form>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await signIn.sendEmailCode(email);
            setSent(true);
          }}
        >
          <label>
            Email <input type="email" value={email} autoComplete="username" onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button type="submit">Email me a code</button>
        </form>
      )}
      {message && <p>{message}</p>}
      {signIn.continueSignedOut && <button onClick={signIn.continueSignedOut}>Continue signed out</button>}
      <p hidden>{STAND_IN_CODE}</p>
    </main>
  );
}

function useAddress() {
  const [address, setAddress] = useState(() => window.location.pathname + window.location.search);
  useEffect(() => {
    const moved = () => setAddress(window.location.pathname + window.location.search);
    window.addEventListener('popstate', moved);
    return () => window.removeEventListener('popstate', moved);
  }, []);
  const navigate = useCallback((href: string) => {
    window.history.pushState(null, '', href);
    // Every move between the fixture's screens is a safe moment: with a newer build waiting, it loads there.
    if (loadWaitingBuild()) return;
    setAddress(href);
  }, []);
  return [address, navigate] as const;
}

type Item = { id: string; title: string };
/** The server's answer for the list, whose field holding the items one build names differently from the next. */
export type Answer = Record<string, Item[]>;

function Items({ itemsOf }: { itemsOf: (answer: Answer) => Item[] }) {
  // The answer is kept as it came and read while drawing, as an app's screen does, so an answer in a shape this
  // build does not know crashes the draw, where the error boundary sees it.
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failed, setFailed] = useState<string>();
  const appDrawn = useAppDrawn();
  const load = () =>
    request<Answer>('/api/items')
      .then(setAnswer)
      .catch((e: Error) => setFailed(e.message));
  useEffect(() => {
    void load();
    // Loaded again whenever the page comes back in front, as an app's screens are.
    const stopReturn = onPageReturn(() => void load());
    const stopReconnect = onReconnect(() => void load());
    return () => {
      stopReturn();
      stopReconnect();
    };
  }, []);
  // Drawn once the list is in or has failed: a failure is shown too, never held back behind the placeholder.
  useLayoutEffect(() => {
    if (answer || failed) appDrawn();
  }, [answer, failed, appDrawn]);
  if (!answer) return failed ? <p>{failed}</p> : null;
  return (
    <ul>
      {itemsOf(answer).map((item) => (
        <li key={item.id}>
          <RowLink href={`/items/${item.id}`}>{item.title}</RowLink>
        </li>
      ))}
    </ul>
  );
}

/** A screen painted first from its saved copy, which crashes on an answer in any other shape, as a screen does. */
function Shelf() {
  const shelf = useScreenData<{ items: string[] }>(copies, '/api/shelf');
  const appDrawn = useAppDrawn();
  useLayoutEffect(() => {
    if (shelf.data || shelf.failure) appDrawn();
  }, [shelf.data, shelf.failure, appDrawn]);
  if (!shelf.data) return shelf.failure ? <p>{shelf.failure}</p> : null;
  return (
    <ul aria-label="Shelf">
      {shelf.data.items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/**
 * The page Apple's sheet opens, once signed in: the account that goes to the app, and the click that hands it over.
 * Signed out, the gate goes to Google before any of this is drawn.
 */
function HandOver() {
  const session = provider.useSession();
  const page = useDesktopSignInBrowserPage({ session, scheme: SCHEME });
  const appDrawn = useAppDrawn();
  useLayoutEffect(() => appDrawn(), [appDrawn]);
  return (
    <main>
      <h1>Hand over to the app</h1>
      <p role="status">{page.state === 'ready' ? `Sign the app in as ${session.person?.email}` : page.state}</p>
      {page.state === 'ready' && <button onClick={page.handOver}>Sign in to the app</button>}
    </main>
  );
}

// Opened with ?long, this tab's screens run well past the window, so a test can scroll them down. Kept for the tab, as
// the moves between screens drop the query.
if (new URLSearchParams(window.location.search).has('long')) sessionStorage.setItem('fixture.long', '1');
const long = sessionStorage.getItem('fixture.long') === '1';

/** The end of a long screen, below rows that run past the window, for the update line's room below the last row. */
function LongEnd() {
  return long ? (
    <>
      <div style={{ height: '200vh' }} aria-hidden="true" />
      <p data-last-row="">The last row of the page</p>
    </>
  ) : null;
}

/**
 * A screen exactly the window's height less the update line, its own bar on top and a box scrolling inside, as some apps
 * are built: the box ends above the line, and the window itself never scrolls. The box keeps room below its last row for
 * the connection line, which is drawn over it.
 */
function Framed() {
  const appDrawn = useAppDrawn();
  useLayoutEffect(() => appDrawn(), [appDrawn]);
  useTitle('Framed');
  // Asks the server whenever the page comes back in front, as an app's screens do, so the screen hears that it is down.
  useEffect(() => onPageReturn(() => void request('/api/items').catch(() => {})), []);
  return (
    <div style={{ height: 'calc(100dvh - var(--app-kit-update-line, 0px))', display: 'flex', flexDirection: 'column' }}>
      <header style={{ padding: 12 }}>The framed screen</header>
      <ConnectionLine />
      <div data-scrolling-box="" style={{ flex: 1, overflow: 'auto', paddingBottom: 'var(--app-kit-connection-line, 0px)' }}>
        <div style={{ height: '200vh' }} aria-hidden="true" />
        <p data-last-row="" style={{ margin: 0 }}>The last row of the box</p>
      </div>
    </div>
  );
}

/**
 * A short screen stretched to the window's height, its last row along the bottom edge and no box scrolling inside, with
 * the connection line's room below it.
 */
function Stretched() {
  const appDrawn = useAppDrawn();
  useLayoutEffect(() => appDrawn(), [appDrawn]);
  useTitle('Stretched');
  useEffect(() => onPageReturn(() => void request('/api/items').catch(() => {})), []);
  return (
    <div style={{ minHeight: '100dvh', marginBottom: 'var(--app-kit-connection-line, 0px)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
      <header style={{ padding: 12 }}>The stretched screen</header>
      <ConnectionLine />
      <p data-last-row="" style={{ margin: 0 }}>The last row of the screen</p>
    </div>
  );
}

/** One screen, with its page title, as each of an app's screens sets its own. */
function Screen({ title, children }: { title: string | null; children: ReactNode }) {
  useTitle(title);
  return children;
}

function App({ itemsOf }: { itemsOf: (answer: Answer) => Item[] }) {
  const [address, navigate] = useAddress();
  const item = /^\/items\/(\w+)/.exec(address)?.[1];
  const path = address.split('?')[0];
  const known = Boolean(item) || ['/', '/later', '/shelf'].includes(path);
  // A screen with no data to wait for is drawn at once; the list, the shelf and the not-found page each say so themselves.
  const appDrawn = useAppDrawn();
  const drawnAtOnce = Boolean(item) || path === '/later';
  useLayoutEffect(() => {
    if (drawnAtOnce) appDrawn();
  }, [drawnAtOnce, appDrawn]);
  const person = usePerson();
  // Signed out there, as only an open gate draws it, the app's sign-in screen: the gate's own trip to Google runs over it.
  if (path === DESKTOP_SIGN_IN_PATH) return person ? <HandOver /> : <DrawnSignIn />;
  if (path === '/sign-in') return <SignInPage navigate={navigate} />;
  if (path === '/framed') return <Framed />;
  if (path === '/stretched') return <Stretched />;
  if (!known) {
    return (
      <NavigateProvider navigate={navigate}>
        <NotFound />
      </NavigateProvider>
    );
  }
  return (
    <NavigateProvider navigate={navigate}>
      <header>
        <div data-bar-name style={BAR_NAME}>
          fixture
        </div>
        <ConnectionLine />
        <AccountMenu items={[{ label: 'Shelf', href: '/shelf' }]} />
        {open && !person && <RowLink href={`/sign-in?${new URLSearchParams({ back: address })}`}>Sign in</RowLink>}
      </header>
      <main>
        <h1>The app at {address}</h1>
        <Screen title={item ? `Item ${item}` : path === '/later' ? 'Later' : path === '/shelf' ? 'Shelf' : null}>
          {item ? <p>Item {item}</p> : path === '/later' ? <Suspense fallback={null}><Later /></Suspense> : path === '/shelf' ? <Shelf /> : <Items itemsOf={itemsOf} />}
        </Screen>
        <RowLink href="/later">Later</RowLink>
        <LongEnd />
      </main>
    </NavigateProvider>
  );
}

/** The name where the signed-out page draws it, as index.html draws it before the code loads. */
const placeholder = (
  <div role="progressbar" style={{ display: 'block', paddingTop: '30vh', textAlign: 'center', font: '600 32px/40px sans-serif' }}>
    fixture
  </div>
);
/** The name where the signed-in bar draws it, as index.html draws it for a browser signed in last time. */
const BAR_NAME = { display: 'block', padding: '12px 16px', font: '600 16px/20px sans-serif' } as const;
const whileReturning = (
  <div role="progressbar" style={BAR_NAME}>
    fixture
  </div>
);
const iphoneSignIn = iphoneSignInForGate({ scheme: SCHEME });

/** Starts the fixture app, given how this build reads the list out of the server's answer. */
export function start(itemsOf: (answer: Answer) => Item[]) {
  reloadOnFailedLoad();
  // The Mac window takes the sign-in the browser hands back where it is.
  if (inMacWindow()) listenForDesktopSignIn();
  nameApp('the fixture');
  configureConnection({ probePath: '/api/health' });
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary placeholder={placeholder}>
        <SignInGate
          provider={provider}
          updateLine={{ scheme: SCHEME }}
          placeholder={placeholder}
          whileReturning={whileReturning}
          iphoneSignIn={iphoneSignIn}
          signedOut={<SignInScreen />}
          waitForFirstDraw
          signUp={signUp}
          open={open}
        >
          <App itemsOf={itemsOf} />
        </SignInGate>
      </ErrorBoundary>
    </StrictMode>,
  );
}
