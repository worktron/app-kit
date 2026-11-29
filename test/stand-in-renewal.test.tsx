// The stand-in's renewal after a sign-in by ticket, for browser tests of a Mac or iPhone window: off unless asked, and
// once a sign-in when asked, as Clerk's renewal of its cookie in WebKit is.
import { afterEach, expect, test } from 'bun:test';
import { act, cleanup, render, screen } from '@testing-library/react';
import { standInSignIn, standInTicket, type StandInSignIn } from '../authentication/stand-in';

afterEach(() => cleanup());

function Shows({ provider }: { provider: StandInSignIn }) {
  const session = provider.useSession();
  return <p role="status">{session.renewing ? 'renewing' : (session.person?.email ?? 'signed out')}</p>;
}

test('by default the stand-in never renews, as before', async () => {
  const provider = standInSignIn();
  const renewed: boolean[] = [];
  function SignIn() {
    const now = provider.useSession();
    const signIn = async () => {
      await now.ticket(standInTicket('ana@example.com'));
      renewed.push(now.renewAfterSignIn());
    };
    return <button onClick={() => void signIn()}>Sign in</button>;
  }
  render(
    <>
      <Shows provider={provider} />
      <SignIn />
    </>,
  );
  await act(async () => screen.getByRole('button').click());
  expect(renewed).toEqual([false]);
  expect(screen.getByRole('status').textContent).toBe('ana@example.com');
});

test('asked to, it renews once after a sign-in by ticket: renewing until the page goes, and gone once', async () => {
  let left = 0;
  const provider = standInSignIn({ renewsAfterSignIn: true, leaveForRenewal: () => void left++ });
  render(<Shows provider={provider} />);
  const answers: boolean[] = [];
  function Renew() {
    const now = provider.useSession();
    return (
      <>
        <button onClick={() => answers.push(now.renewAfterSignIn())}>Renew</button>
        <button onClick={async () => void (await now.ticket(standInTicket('ana@example.com')))}>Sign in</button>
      </>
    );
  }
  render(<Renew />);
  // Not before a sign-in by ticket: a page signed in another way has nothing to renew here.
  await act(async () => screen.getByRole('button', { name: 'Renew' }).click());
  await act(async () => screen.getByRole('button', { name: 'Sign in' }).click());
  await act(async () => screen.getByRole('button', { name: 'Renew' }).click());
  await act(async () => screen.getByRole('button', { name: 'Renew' }).click());
  expect(answers).toEqual([false, true, false]);
  expect(left).toBe(1);
  expect(screen.getByRole('status').textContent).toBe('renewing');
});
