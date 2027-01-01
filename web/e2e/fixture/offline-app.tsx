import { lazy, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConnectionLine, NewBuildLine, openedFromCopy, startWebPush, useOfflineCopy } from '../..';

// An app that opens from its copy when the server does not answer, with the kit's notifications beside it, which share the
// one worker. Its other screen is in a file of its own, loaded when it is first opened.
const Later = lazy(() => import('./Later'));

function App({ build }: { build: string }) {
  useOfflineCopy();
  const [later, setLater] = useState(false);
  return (
    <main>
      <NewBuildLine appName="Offline" />
      <ConnectionLine />
      <h1>The {build} build</h1>
      <p data-testid="opened">{openedFromCopy() ? 'from the copy' : 'from the server'}</p>
      <button onClick={() => setLater(true)}>Later</button>
      <Suspense>{later && <Later />}</Suspense>
      <p id="started">starting</p>
    </main>
  );
}

export function startOffline(build: string) {
  // A Clerk script as Clerk's own loader asks for it, when the test names a host that serves one.
  const clerk = new URLSearchParams(window.location.search).get('clerk') ?? sessionStorage.getItem('clerk');
  if (clerk) {
    sessionStorage.setItem('clerk', clerk);
    const script = document.createElement('script');
    script.src = `${clerk}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`;
    script.crossOrigin = 'anonymous';
    document.head.append(script);
  }
  createRoot(document.getElementById('root')!).render(<App build={build} />);
  void startWebPush({ publicKey: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8', register: async () => {} }).then(() => {
    document.getElementById('started')!.textContent = 'started';
  });
}
