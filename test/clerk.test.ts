import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { checkEmailCode, cleanCode, clerkReason, googleAccountParams, messageFor, sendEmailCode, SIGN_UP_UNFINISHED, type EmailCodeSignIn, type EmailCodeSignUp } from '../authentication/clerk/email-code';
import { clerkMove, finishGoogleReturn, noAccountIn, startGoogle, startProvider, unfinishedReason, whileGoogleReturns, type GoogleStartSignIn, type RedirectClerk } from '../authentication/clerk/google';
import { signOutOfClerk } from '../authentication/clerk/sign-out';
import { signInWithTicket, type TicketSignIn } from '../authentication/clerk/ticket';
import { SIGN_IN_UNREACHABLE, TICKET_FAILED } from '../web/sign-in/provider';
import refusals from './fixtures/clerk-refused-return.json';
import { firstFactorError, signInFrom, thrownError } from './clerk-errors';
import recorded from './fixtures/clerk-sign-up.json';

const apiError = (code: string) => ({ errors: [{ code, message: 'from Clerk' }] });

/** A stand-in for Clerk's sign-in object that records each call and fails the ones it is told to. */
function fakeSignIn(fail: Partial<Record<'create' | 'sendCode' | 'verifyCode' | 'finalize', unknown>> = {}) {
  const calls: string[] = [];
  const signIn: EmailCodeSignIn & { status: string } = {
    status: 'needs_identifier',
    async create({ identifier, signUpIfMissing }) {
      calls.push(`create ${identifier}${signUpIfMissing ? ' signUpIfMissing' : ''}`);
      if (!fail.create) signIn.status = 'needs_first_factor';
      return { error: fail.create ?? null };
    },
    emailCode: {
      async sendCode(...params: unknown[]) {
        calls.push(params.length ? `sendCode ${JSON.stringify(params)}` : 'sendCode');
        return { error: fail.sendCode ?? null };
      },
      async verifyCode({ code }) {
        calls.push(`verifyCode ${code}`);
        if (!fail.verifyCode) signIn.status = 'complete';
        return { error: fail.verifyCode ?? null };
      },
    },
    async finalize() {
      calls.push('finalize');
      return { error: fail.finalize ?? null };
    },
  };
  return { signIn, calls };
}

test('a code keeps its digits only, up to six', () => {
  expect(cleanCode('48 12-07')).toBe('481207');
  expect(cleanCode('4812079')).toBe('481207');
});

describe('what the person is told', () => {
  test('which address has no account', () => {
    expect(messageFor(apiError('form_identifier_not_found'), 'someone@example.com')).toBe('There is no account for someone@example.com.');
  });

  test('read off the error itself when there is no list', () => {
    expect(messageFor({ code: 'verification_expired' }, 'a@example.com')).toBe('That code has expired. Send a new one.');
  });

  test("anything else is a plain retry line, never Clerk's own text", () => {
    expect(messageFor(apiError('something_new'), 'a@example.com')).toBe('Signing in did not work. Try again.');
  });
});

test('an emailed code starts a sign-in for the address, then emails it on that same sign-in', async () => {
  const { signIn, calls } = fakeSignIn();
  expect(await sendEmailCode(signIn, 'a@example.com')).toEqual({ ok: true });
  expect(calls).toEqual(['create a@example.com', 'sendCode']);
});

test('an unknown address stops before any email goes out', async () => {
  const { signIn, calls } = fakeSignIn({ create: apiError('form_identifier_not_found') });
  expect(await sendEmailCode(signIn, 'x@example.com')).toEqual({ ok: false, message: 'There is no account for x@example.com.' });
  expect(calls).toEqual(['create x@example.com']);
});

test('a right code makes the session active, a wrong one leaves it alone', async () => {
  const right = fakeSignIn();
  await sendEmailCode(right.signIn, 'a@example.com');
  expect(await checkEmailCode(right.signIn, '481207', 'a@example.com')).toEqual({ ok: true });
  expect(right.calls.slice(2)).toEqual(['verifyCode 481207', 'finalize']);

  const wrong = fakeSignIn({ verifyCode: apiError('form_code_incorrect') });
  await sendEmailCode(wrong.signIn, 'a@example.com');
  expect((await checkEmailCode(wrong.signIn, '000000', 'a@example.com')).ok).toBe(false);
  expect(wrong.calls).not.toContain('finalize');
});

describe('a Clerk call that throws instead of handing back its error', () => {
  const offline = new TypeError('Failed to fetch');
  const unreachable = { ok: false as const, message: SIGN_IN_UNREACHABLE };
  let warned: ReturnType<typeof spyOn<Console, 'warn'>>;
  beforeEach(() => {
    warned = spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warned.mockRestore());
  const rejects = () => Promise.reject(offline);

  test('sending answers that sign-in could not be reached, whichever call threw, and the console says why', async () => {
    const atCreate = fakeSignIn().signIn;
    atCreate.create = rejects;
    expect(await sendEmailCode(atCreate, 'a@example.com')).toEqual(unreachable);
    const atSend = fakeSignIn().signIn;
    atSend.emailCode.sendCode = rejects;
    expect(await sendEmailCode(atSend, 'a@example.com')).toEqual(unreachable);
    expect(warned.mock.calls).toEqual(Array(2).fill(['[app-kit clerk] the emailed code was not sent: no code (no HTTP status): Failed to fetch']));
  });

  test('checking answers so too, for the code, the session and a new account', async () => {
    const atVerify = fakeSignIn().signIn;
    atVerify.emailCode.verifyCode = rejects;
    expect(await checkEmailCode(atVerify, '481207', 'a@example.com')).toEqual(unreachable);
    const atFinalize = fakeSignIn().signIn;
    atFinalize.finalize = rejects;
    expect(await checkEmailCode(atFinalize, '481207', 'a@example.com')).toEqual(unreachable);
    const newAccount = fakeSignIn({ verifyCode: apiError('sign_up_if_missing_transfer') }).signIn;
    const signUp: EmailCodeSignUp = { status: null, missingFields: [], create: rejects, finalize: rejects };
    expect(await checkEmailCode(newAccount, '481207', 'a@example.com', signUp)).toEqual(unreachable);
    expect(warned.mock.calls).toEqual(Array(3).fill(['[app-kit clerk] the emailed code was not checked: no code (no HTTP status): Failed to fetch']));
  });

  test("one that carries Clerk's own answer keeps the words for it", async () => {
    const { signIn } = fakeSignIn();
    signIn.emailCode.verifyCode = () => Promise.reject(apiError('verification_expired'));
    expect(await checkEmailCode(signIn, '481207', 'a@example.com')).toEqual({ ok: false, message: 'That code has expired. Send a new one.' });
  });
});

test('Google is told the account to sign in as, or asked for its list', () => {
  expect(googleAccountParams('ana@example.com')).toEqual({ oidcLoginHint: 'ana@example.com' });
  expect(googleAccountParams(null)).toEqual({ oidcPrompt: 'select_account' });
});

describe('the trip to Google', () => {
  const BACK = `${window.location.origin}/sso-callback`;
  const GOOGLE = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=example';

  /** Clerk's classic sign-in as Google's start uses it: records what it is handed, and answers with `google`. */
  function fakeStart(google: string | null = GOOGLE, fails?: unknown) {
    const asked: unknown[] = [];
    const signIn: GoogleStartSignIn = {
      async create(params) {
        asked.push(params);
        if (fails) throw fails;
        return { status: 'needs_first_factor', firstFactorVerification: { externalVerificationRedirectURL: google ? new URL(google) : null } };
      },
    };
    return { signIn, asked };
  }

  test('Continue as hands Clerk the account, and the page goes to the Google address Clerk answers', async () => {
    const { signIn, asked } = fakeStart();
    const went: string[] = [];
    expect(await startGoogle(signIn, { back: BACK, account: 'ana@example.com', go: (address) => went.push(address) })).toEqual({ ok: true });
    expect(asked).toEqual([{ strategy: 'oauth_google', redirectUrl: BACK, actionCompleteRedirectUrl: BACK, oidcLoginHint: 'ana@example.com' }]);
    expect(went).toEqual([GOOGLE]);
  });

  test('Use a different account asks Clerk for Google’s list, with no account', async () => {
    const { signIn, asked } = fakeStart();
    await startGoogle(signIn, { back: BACK, account: null, go: () => {} });
    expect(asked).toEqual([{ strategy: 'oauth_google', redirectUrl: BACK, actionCompleteRedirectUrl: BACK, oidcPrompt: 'select_account' }]);
  });

  test('a sign-in Clerk answers with no Google address, or refuses, goes nowhere and says to try again', async () => {
    const went: string[] = [];
    const go = (address: string) => went.push(address);
    expect(await startGoogle(fakeStart(null).signIn, { back: BACK, account: 'ana@example.com', go })).toEqual({ ok: false, message: messageFor(undefined, 'ana@example.com') });
    const refused = apiError('form_identifier_not_found');
    expect(await startGoogle(fakeStart(GOOGLE, refused).signIn, { back: BACK, account: 'ana@example.com', go })).toEqual({ ok: false, message: messageFor(refused, 'ana@example.com') });
    expect(went).toEqual([]);
  });

  test('Microsoft is asked of Clerk as Google is, with the account named or the list asked for, and its refusal names Microsoft', async () => {
    const { signIn, asked } = fakeStart('https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=x');
    const went: string[] = [];
    expect(await startProvider(signIn, 'microsoft', { back: BACK, account: 'ana@example.com', go: (address) => went.push(address) })).toEqual({ ok: true });
    await startProvider(signIn, 'microsoft', { back: BACK, account: null, go: () => {} });
    expect(asked).toEqual([
      { strategy: 'oauth_microsoft', redirectUrl: BACK, actionCompleteRedirectUrl: BACK, oidcLoginHint: 'ana@example.com' },
      { strategy: 'oauth_microsoft', redirectUrl: BACK, actionCompleteRedirectUrl: BACK, oidcPrompt: 'select_account' },
    ]);
    expect(went).toEqual(['https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=x']);
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      await startProvider(fakeStart(null).signIn, 'microsoft', { back: BACK, account: null, go: () => {} });
      expect(warn.mock.calls).toEqual([['[app-kit clerk] Microsoft did not start: the sign-in is needs_first_factor, with no Microsoft address']]);
    } finally {
      warn.mockRestore();
    }
  });

  test('a return that ended with no session is explained by Clerk’s own sign-in, its status and its first factor’s error', () => {
    expect(unfinishedReason({ client: null })).toBe('no sign-in in this browser');
    const refused = { status: 422, errors: [{ code: 'external_account_email_address_verification_required', message: 'Verify the email.' }] };
    expect(unfinishedReason({ client: { signIn: { status: 'needs_identifier', firstFactorVerification: { status: 'failed', error: refused } } } })).toBe(
      'sign-in needs_identifier, first factor failed, external_account_email_address_verification_required (HTTP 422): Verify the email.',
    );
    // As Clerk's script holds it: the one error itself, with no list around it.
    expect(unfinishedReason({ client: { signIn: { status: 'needs_identifier', firstFactorVerification: { status: 'failed', error: firstFactorError(refusals.restricted) } } } })).toBe(
      'sign-in needs_identifier, first factor failed, sign_up_mode_restricted (no HTTP status): New sign-ups are currently restricted.',
    );
    expect(unfinishedReason({ client: { signIn: { status: null, firstFactorVerification: null } } })).toBe('sign-in without a status, first factor without a status');
  });

  test('a return refused because the person has no account is told apart, with the address when Clerk’s answer names it', () => {
    const refusedWith = (error: unknown, status = 'failed', identifier: string | null = null) => ({ client: { signIn: { status: 'needs_identifier', identifier, firstFactorVerification: { status, error } } } });
    const nobody = { client: null };
    for (const { name, answer, email } of [
      { name: 'restricted', answer: refusals.restricted, email: null },
      { name: 'not allowed', answer: refusals.notAllowed, email: 'new-person@example.com' },
      { name: 'not found', answer: refusals.notFound, email: null },
    ]) {
      expect([name, noAccountIn(refusedWith(firstFactorError(answer)))]).toEqual([name, { email }]);
      expect([name, noAccountIn(nobody, thrownError(answer))]).toEqual([name, { email }]);
    }
    expect(noAccountIn(refusedWith(firstFactorError(refusals.restricted), 'failed', 'new-person@example.com'))).toEqual({ email: 'new-person@example.com' });

    // Anything else is worth trying again: a cancelled trip, a request lost while Clerk made the account, and a sign-up
    // Clerk went on to that wants more from the person.
    expect(noAccountIn(nobody)).toBeUndefined();
    expect(noAccountIn({ client: { signIn: signInFrom(refusals.cancelled) } })).toBeUndefined();
    expect(noAccountIn(refusedWith(firstFactorError(refusals.notFound), 'transferable'), new Error('offline'))).toBeUndefined();
    expect(noAccountIn(refusedWith(firstFactorError(refusals.notFound), 'transferable'))).toBeUndefined();
  });

  test('a refused start writes Clerk’s own reason to the console, since the person is told only to try again', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      // Clerk's API error as clerk-js throws it: the status on the error, the code and words in its first error.
      const refused = { status: 400, errors: [{ code: 'example_refusal', message: 'Refused.', longMessage: 'Refused, at length.' }] };
      await startGoogle(fakeStart(GOOGLE, refused).signIn, { back: BACK, account: 'ana@example.com', go: () => {} });
      expect(warn.mock.calls).toEqual([['[app-kit clerk] Google did not start: example_refusal (HTTP 400): Refused, at length.']]);
    } finally {
      warn.mockRestore();
    }
    expect(clerkReason(new Error('offline'))).toBe('no code (no HTTP status): offline');
    expect(clerkReason(apiError('form_identifier_not_found'))).toBe('form_identifier_not_found (no HTTP status): from Clerk');
  });

  test('back from Google, Clerk’s move to the return page stays in the page, and any other move loads', async () => {
    const loads: string[] = [];
    const windowNavigate = (to: URL | string) => void loads.push(new URL(to).pathname);
    // Clerk's handling of the return, as clerk-js 6.42.3 finishes a sign-in it had to make an account for: the session
    // made, it moves to the after-sign-in address through its router with the path alone (`navigate`, `stripOrigin`).
    const finish = async (after: string) => {
      await Promise.resolve();
      clerkMove(after, { windowNavigate });
      return 'finished';
    };
    expect(await whileGoogleReturns('/sso-callback', () => finish('/sso-callback'))).toBe('finished');
    expect(loads).toEqual([]);

    await whileGoogleReturns('/sso-callback', () => finish('/sign-in'));
    expect(loads).toEqual(['/sign-in']);

    // Outside a return, every move Clerk makes loads, as it does with no router given.
    clerkMove('/sso-callback', { windowNavigate });
    expect(loads).toEqual(['/sign-in', '/sso-callback']);
  });

  describe('through the loaded Clerk', () => {
    const page = globalThis as { Clerk?: RedirectClerk };
    afterEach(() => {
      delete page.Clerk;
      window.history.replaceState(null, '', '/');
    });

    /**
     * The loaded Clerk, finishing a return when the test lets it: as clerk-js 6.42.3 does, the session made, it moves
     * to the after-sign-in address through its router; with none, it calls the function it was given.
     */
    function loadedClerk(signsIn: boolean) {
      let letGo = () => {};
      const held = new Promise<void>((resolve) => (letGo = resolve));
      const loads: string[] = [];
      const clerk: RedirectClerk = {
        session: null,
        async handleRedirectCallback(params, customNavigate) {
          await held;
          if (!signsIn) return customNavigate?.('/sign-in');
          clerk.session = { id: 'sess_1' };
          clerkMove(params.signInFallbackRedirectUrl, { windowNavigate: (to) => void loads.push(new URL(to).pathname) });
        },
      };
      return { clerk, loads, letGo };
    }

    /** Clerk React's useClerk() as 6.18.1 has it: starts the loaded Clerk's handling, neither waiting nor passing it on. */
    const reactWrapper = (loaded: RedirectClerk): RedirectClerk => ({
      session: null,
      async handleRedirectCallback(params) {
        loaded.handleRedirectCallback(params).catch(() => {});
      },
    });

    test('a sign-in Clerk had to make an account for stays on the page, however long Clerk takes', async () => {
      window.history.replaceState(null, '', '/sso-callback');
      const { clerk, loads, letGo } = loadedClerk(true);
      page.Clerk = clerk;
      let unfinished = 0;
      const finishing = finishGoogleReturn(reactWrapper(clerk), () => unfinished++);
      letGo();
      await finishing;
      expect(loads).toEqual([]);
      expect(unfinished).toBe(0);
    });

    test('Clerk is given the address with where the person was on it, so its own load of it knows what the sign-in is for', async () => {
      const asked: string[] = [];
      const clerk: RedirectClerk = {
        session: null,
        async handleRedirectCallback(params) {
          asked.push(params.signInFallbackRedirectUrl, params.signUpFallbackRedirectUrl);
          clerk.session = { id: 'sess_1' };
        },
      };
      page.Clerk = clerk;
      const back = '/desktop-sign-in?nonce=abc&account=choose';
      window.history.replaceState(null, '', `/sso-callback?${new URLSearchParams({ return_to: back, something: 'else' })}`);
      await finishGoogleReturn(reactWrapper(clerk), () => {});
      const carried = `/sso-callback?${new URLSearchParams({ return_to: back })}`;
      expect(asked).toEqual([carried, carried]);
    });

    test('a return Clerk ends with no session says so to the gate', async () => {
      window.history.replaceState(null, '', '/sso-callback');
      const { clerk, letGo } = loadedClerk(false);
      page.Clerk = clerk;
      let unfinished = 0;
      const finishing = finishGoogleReturn(reactWrapper(clerk), () => unfinished++);
      letGo();
      await finishing;
      expect(unfinished).toBe(1);
    });
  });

  test('a return Clerk fails still lets later moves load', async () => {
    const loads: string[] = [];
    await expect(whileGoogleReturns('/sso-callback', () => Promise.reject(new Error('from Clerk')))).rejects.toThrow('from Clerk');
    clerkMove('/sso-callback', { windowNavigate: (to) => void loads.push(new URL(to).pathname) });
    expect(loads).toEqual(['/sso-callback']);
  });
});

describe('a one-time ticket from the browser', () => {
  /** Clerk's sign-in object as a ticket uses it, failing the step it is told to. */
  function fakeTicketSignIn(fail: Partial<Record<'ticket' | 'finalize', unknown>> = {}, completes = true) {
    const calls: string[] = [];
    const signIn: TicketSignIn & { status: string } = {
      status: 'needs_identifier',
      async ticket({ ticket }) {
        calls.push(`ticket ${ticket}`);
        if (!fail.ticket && completes) signIn.status = 'complete';
        return { error: fail.ticket ?? null };
      },
      async finalize() {
        calls.push('finalize');
        return { error: fail.finalize ?? null };
      },
    };
    return { signIn, calls };
  }

  test('signs in with the ticket and makes its session the active one', async () => {
    const { signIn, calls } = fakeTicketSignIn();
    expect(await signInWithTicket(signIn, 'tkt_1')).toEqual({ ok: true });
    expect(calls).toEqual(['ticket tkt_1', 'finalize']);
  });

  test('a ticket Clerk refuses, as an expired or used one, makes no session and says to try again', async () => {
    const { signIn, calls } = fakeTicketSignIn({ ticket: apiError('sign_in_token_expired') });
    expect(await signInWithTicket(signIn, 'tkt_1')).toEqual({ ok: false, message: TICKET_FAILED });
    expect(calls).toEqual(['ticket tkt_1']);
  });

  test('a sign-in left unfinished, or a session that will not become active, says the same', async () => {
    expect(await signInWithTicket(fakeTicketSignIn({}, false).signIn, 'tkt_1')).toEqual({ ok: false, message: TICKET_FAILED });
    expect(await signInWithTicket(fakeTicketSignIn({ finalize: apiError('session_exists') }).signIn, 'tkt_1')).toEqual({ ok: false, message: TICKET_FAILED });
  });
});

describe('sign-up by emailed code', () => {
  const NEW = 'new-person+clerk_test@example.com';
  /** Clerk's errors as its SDK hands them over: the API's list, with each one's code. */
  const fromApi = (answer: { body: { errors?: unknown[] } }) => ({ errors: answer.body.errors });
  // Clerk's documented answer to a right code for an address with no account; the instance recorded against did not
  // give it for the test code, so it is Clerk's documentation here, not a recording (fixtures/clerk-sign-up.json).
  const transfer = apiError('sign_up_if_missing_transfer');

  /** Clerk's sign-up object as the transfer uses it, ending at the status it is told. */
  function fakeSignUp(ends: { status: string; missingFields?: string[] } = { status: 'complete' }) {
    const calls: string[] = [];
    const signUp: EmailCodeSignUp & { status: string | null; missingFields: string[] } = {
      status: null,
      missingFields: [],
      async create(params) {
        calls.push(`signUp.create ${JSON.stringify(params)}`);
        signUp.status = ends.status;
        signUp.missingFields = ends.missingFields ?? [];
        return { error: null };
      },
      async finalize() {
        calls.push('signUp.finalize');
        return { error: null };
      },
    };
    return { signUp, calls };
  }

  test("with sign-up off, an address with no account stops at Clerk's recorded answer and is told it has none", async () => {
    expect(recorded.signInUnknown.body.errors?.[0]?.code).toBe('form_identifier_not_found');
    const { signIn, calls } = fakeSignIn({ create: fromApi(recorded.signInUnknown) });
    expect(await sendEmailCode(signIn, NEW)).toEqual({ ok: false, message: `There is no account for ${NEW}.` });
    expect(calls).toEqual([`create ${NEW}`]);
  });

  test('with sign-up on, the sign-in is started to sign up if missing and the code goes out on it, as Clerk answered it', async () => {
    // Recorded: an address with no account is offered an emailed code just as one with an account is.
    expect(recorded.signInSignUpIfMissing.body.response?.status).toBe('needs_first_factor');
    expect(recorded.signInSignUpIfMissing.body.response?.supported_first_factors.map((f) => f.strategy)).toContain('email_code');
    const { signIn, calls } = fakeSignIn();
    expect(await sendEmailCode(signIn, NEW, { signUp: true })).toEqual({ ok: true });
    expect(calls).toEqual([`create ${NEW} signUpIfMissing`, 'sendCode']);
  });

  test("a wrong code, as Clerk recorded it, says so and makes no account", async () => {
    const { signIn } = fakeSignIn({ verifyCode: fromApi(recorded.wrongCode) });
    const { signUp, calls } = fakeSignUp();
    expect(await checkEmailCode(signIn, '000000', NEW, signUp)).toEqual({ ok: false, message: 'That code did not match. Use the newest email, or send a new code.' });
    expect(calls).toEqual([]);
  });

  test("on Clerk's documented answer to a right code for a new address (not recorded), the account is made and signed in to", async () => {
    const { signIn } = fakeSignIn({ verifyCode: transfer });
    const { signUp, calls } = fakeSignUp();
    expect(await checkEmailCode(signIn, '424242', NEW, signUp)).toEqual({ ok: true });
    expect(calls).toEqual(['signUp.create {"transfer":true}', 'signUp.finalize']);
  });

  test('an account Clerk wants more for, such as a password, is told it did not finish, and the log names what is missing', async () => {
    const logged: string[] = [];
    const { signIn } = fakeSignIn({ verifyCode: transfer });
    const { signUp, calls } = fakeSignUp({ status: 'missing_requirements', missingFields: ['password'] });
    expect(await checkEmailCode(signIn, '424242', NEW, signUp, (line) => logged.push(line))).toEqual({ ok: false, message: SIGN_UP_UNFINISHED });
    expect(calls).toEqual(['signUp.create {"transfer":true}']);
    expect(logged).toEqual(['[sign-in] sign-up for a new account did not finish: Clerk is missing_requirements and still wants password']);
  });

  test('an app that takes no new accounts says so, rather than to try again', () => {
    for (const code of ['sign_up_mode_restricted', 'sign_up_restricted_waitlist', 'not_allowed_access']) {
      expect(messageFor(apiError(code), NEW)).toBe(`This app is not taking new accounts for ${NEW}.`);
    }
  });
});

describe('signing out of Clerk', () => {
  /** Clerk holding one session, whose sign-out does `then` to its list, as each case did against its development instance. */
  function fakeClerk(then: (sessions: string[]) => void) {
    const calls: string[] = [];
    const sessions = ['sess_1'];
    return {
      calls,
      sessions,
      client: {
        signedInSessions: sessions,
        reload: async () => {
          calls.push('reload');
          sessions.splice(0, sessions.length, 'sess_1');
        },
      },
      signOut: async () => {
        calls.push('signOut');
        // With an empty list Clerk answers at once and asks its server nothing.
        if (sessions.length > 0) then(sessions);
      },
    };
  }

  test('a sign-out that worked resolves', async () => {
    const clerk = fakeClerk((sessions) => sessions.splice(0));
    await signOutOfClerk(clerk, () => true);
    expect(clerk.calls).toEqual(['signOut']);
  });

  test('a sign-out Clerk calls done with the session still in its list is a failure', async () => {
    await expect(signOutOfClerk(fakeClerk(() => {}), () => true)).rejects.toThrow('still holds the session');
  });

  test('with no connection Clerk is not asked, so it still knows the session for the next try', async () => {
    const clerk = fakeClerk((sessions) => sessions.splice(0));
    await expect(signOutOfClerk(clerk, () => false)).rejects.toThrow('no connection');
    expect(clerk.calls).toEqual([]);
  });

  test('a connection lost in the middle is a failure, and the next try reads the sessions again before it signs out', async () => {
    const clerk = fakeClerk((sessions) => sessions.splice(0));
    const online = [true, false];
    await expect(signOutOfClerk(clerk, () => online.shift()!)).rejects.toThrow('connection was lost');
    await signOutOfClerk(clerk, () => true);
    expect(clerk.calls).toEqual(['signOut', 'reload', 'signOut']);
    expect(clerk.sessions).toEqual([]);
  });

  test("Clerk's own error reaches the gate", async () => {
    const clerk = { ...fakeClerk(() => {}), signOut: async () => Promise.reject(new Error('500')) };
    await expect(signOutOfClerk(clerk, () => true)).rejects.toThrow('500');
  });
});
