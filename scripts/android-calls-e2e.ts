#!/usr/bin/env bun
/*
 * An Android phone's calls on a windowless emulator, the check for a change to the calls plugin's Android code:
 * test/fixtures/android-calls-app, README.md's shell with the calls plugin, built with no Firebase project and started
 * with `app-kit android run emulator` against a site served here, with a ring route that says what the run tells it to.
 *
 * Google sends an app with no Firebase project nothing, so the run hands Firebase's own receiver in the app the message
 * Google would, as the app itself (`run-as`), with the leave to start a service that Google's high-priority message
 * brings. From there on everything is the phone's own: the closed app starts, the lock screen, the unlock, the ring.
 *
 * It runs the ring rules' tests first (plugin/android/src/test), then takes the phone through: what the person allows,
 * a call to a closed app on a locked phone answered through the unlock, declined, given up by the caller and answered by
 * nobody, a call while the phone is in use, a call in Doze, and one with notifications off. Screenshots and the log are
 * left in test-results/android-calls-e2e.
 *
 * Usage: bun scripts/android-calls-e2e.ts. Needs the Android tools (README.md's "Testing the Android app yourself"). The
 * run ends its emulator; with ANDROID_E2E_KEEP=1 a failed run keeps it and the site up until the run is stopped.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ringData } from '../tauri/calls/ring.ts';
import { testsFolder, useOwnFolder } from '../testing/temporary-folder.ts';
import { emulatorSteps, STEP_MS } from './android-emulator.ts';

const ROOT = resolve(import.meta.dir, '..');
const FIXTURE = join(ROOT, 'test/fixtures/android-calls-app');
const EVIDENCE = join(ROOT, 'test-results/android-calls-e2e');
const APP_ID = 'com.example.calls';
const SCREEN = `${APP_ID}/app.kit.calls.IncomingCallActivity`;
const PIN = '1234';
/** "Within about a second": the phone asks once a second, and each look at it through adb takes part of another. */
const SOON_MS = 2500;

useOwnFolder(testsFolder(ROOT));
rmSync(EVIDENCE, { recursive: true, force: true });
mkdirSync(EVIDENCE, { recursive: true });
const say = (line: string) => console.log(`[android-calls-e2e] ${line}`);

// The site: one page, and the ring route.
const built = await Bun.build({ entrypoints: [join(FIXTURE, 'page.ts')], target: 'browser' });
if (!built.success) throw new Error(`the fixture's page does not build: ${built.logs.join('\n')}`);
const script = await built.outputs[0]!.text();
const html = '<!doctype html><meta name="viewport" content="width=device-width"><title>Calls</title><style>body{color:#eee;font:18px system-ui;margin:24px}button{font:inherit;display:block;margin:12px 0}</style><body><script type="module" src="/page.js"></script>';

type Said = { at: number; secret?: string; phone?: string; what?: string };
type Call = { over: { missed: boolean } | null; said: Said[] };
const calls = new Map<string, Call>();
const server = Bun.serve({
  port: 0,
  hostname: 'localhost',
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/page.js') return new Response(script, { headers: { 'content-type': 'text/javascript' } });
    if (pathname.startsWith('/api/ring/')) {
      const call = calls.get(pathname.slice('/api/ring/'.length));
      if (!call || request.method !== 'POST') return new Response(null, { status: 404 });
      call.said.push({ at: Date.now(), ...((await request.json()) as object) });
      return Response.json(call.over ? { ringing: false, ...call.over } : { ringing: true });
    }
    if (pathname.startsWith('/api/')) return Response.json({ ok: true });
    return new Response(html, { headers: { 'content-type': 'text/html' } });
  },
});
const env = { ...process.env, TAURI_PAGE_ADDRESS: `http://localhost:${server.port}/` };
const { runScript, start, adb, ask, screenshot, screen, waitFor, tap, activityInFront, processOf, logLength, logSince, waitForLog, end } = emulatorSteps({ evidence: EVIDENCE, env, say });

async function until(step: string, wanted: () => Promise<boolean> | boolean, ms = STEP_MS): Promise<number> {
  const from = Date.now();
  while (!(await wanted())) {
    if (Date.now() - from > ms) {
      await screenshot(`failed-${step.replaceAll(' ', '-')}`);
      throw new Error(`${step}: not so after ${ms} ms`);
    }
    await Bun.sleep(100);
  }
  return Date.now() - from;
}

function must(step: string, holds: boolean, instead?: unknown): void {
  if (!holds) throw new Error(`${step}: not so${instead === undefined ? '' : `, but ${JSON.stringify(instead)}`}`);
  say(`ok: ${step}`);
}

/** The app's notifications now, by the channel each is on. */
async function notifications(): Promise<{ ringing: number; missed: number }> {
  const mine = await ask(`dumpsys notification --noredact | sed -n '/Notification List:/,/Snoozed notifications/p' | grep 'NotificationRecord(.*pkg=${APP_ID} ' || true`);
  const on = (channel: string) => mine.split('\n').filter((record) => record.includes(`Notification(channel=${channel} `)).length;
  // Android adds a heading of its own over several, on the same channel.
  const headings = mine.split('\n').filter((record) => record.includes('AUTOGROUP_SUMMARY')).length;
  return { ringing: on('app-kit-calls'), missed: on('app-kit-missed-calls') - headings };
}

/** Whether the phone plays a ringtone. */
async function ringtone(): Promise<boolean> {
  return /usage=USAGE_NOTIFICATION_RINGTONE[^\n]*state:started|state:started[^\n]*usage=USAGE_NOTIFICATION_RINGTONE/.test(await ask('dumpsys audio | grep USAGE_NOTIFICATION_RINGTONE || true'));
}

const locked = async () => /isKeyguardShowing=true|mKeyguardShowing=true|KeyguardShowing=true/.test(await ask('dumpsys activity activities | grep -i keyguardShowing || true'));
const awake = async () => /mWakefulness=Awake/.test(await ask('dumpsys power | grep mWakefulness= || true'));

/** Closes the app as a phone does by itself in time: its process is gone, and no window of it is left in front. */
async function close(): Promise<void> {
  await adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
  await until('the app is closed', async () => {
    await adb('shell', 'am', 'kill', APP_ID);
    return !(await processOf(APP_ID));
  }, 20_000);
}

async function lock(): Promise<void> {
  await adb('shell', 'input', 'keyevent', 'KEYCODE_SLEEP');
  await until('the phone is locked and dark', async () => (await locked()) && !(await awake()), 20_000);
}

/** Waits for Android's own page asking for the PIN, which screenshots show black. */
const pinAsked = (step: string) => waitFor(step, /PIN/, [], true);

async function enterPin(): Promise<void> {
  await adb('shell', 'input', 'text', PIN);
  await adb('shell', 'input', 'keyevent', 'KEYCODE_ENTER');
}

const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** The message Google would hand the app for a call. One that came `late`, without its high priority, lets the app start no service. */
async function push(id: string, name = 'Sam', late = false): Promise<Call> {
  const call = calls.get(id) ?? { over: null, said: [] };
  calls.set(id, call);
  const data = ringData({ call: id, name, address: `/call/${id}`, ring: `/api/ring/${id}`, secret: `secret-${id}`, missed: { title: name, body: `You missed call ${id}.` } });
  const message = { ...data, from: '000000000000', 'google.message_id': `${id}-${Date.now()}`, 'google.delivered_priority': late ? 'normal' : 'high', 'google.original_priority': 'high' };
  const extras = Object.entries(message).map(([key, value]) => `--es ${key} ${quoted(value)}`).join(' ');
  if (late) {
    // A tap on a notification's button allows it too, for 30 seconds.
    const user = /uid:(\d+)/.exec(await ask(`pm list packages -U ${APP_ID}`))?.[1];
    await until('what earlier messages allowed is over', async () => !new RegExp(`UID=${user}\\b`).test(await ask('cmd deviceidle tempwhitelist')), 40_000);
  }
  else await adb('shell', 'cmd', 'deviceidle', 'tempwhitelist', '-d', '10000', APP_ID);
  const answer = await adb('shell', `run-as ${APP_ID} am broadcast --user 0 -a com.google.android.c2dm.intent.RECEIVE -n ${APP_ID}/com.google.firebase.iid.FirebaseInstanceIdReceiver ${extras}`);
  if (!/Broadcast completed/.test(answer)) throw new Error(`the message did not reach the app: ${answer}`);
  return call;
}

const told = (call: Call) => call.said.filter((word) => word.what).map((word) => word.what);

/** Rings the closed app on the locked phone, and waits for the call's screen. */
async function ringLocked(id: string): Promise<Call> {
  await close();
  await lock();
  const call = await push(id);
  await until(`call ${id} takes the locked screen`, async () => (await activityInFront()) === SCREEN, 15_000);
  must(`call ${id}: the screen is on and the phone still locked`, (await awake()) && (await locked()));
  return call;
}

let failed: unknown = null;
try {
  rmSync(join(FIXTURE, 'src-tauri/gen'), { recursive: true, force: true });
  await runScript(['bunx', 'tauri', 'android', 'init', '--ci', '--skip-targets-install'], FIXTURE, env);
  await runScript(['bun', join(ROOT, 'bin/app-kit.ts'), 'icons', 'render', join(ROOT, 'test/fixtures/icons/drawings'), '--tauri', join(FIXTURE, 'src-tauri'), '--android-background', '#050505']);
  await start(FIXTURE);
  await runScript(['./gradlew', '--quiet', ':tauri-plugin-calls:testDebugUnitTest'], join(FIXTURE, 'src-tauri/gen/android'), env);
  say('ok: the ring rules\' tests');

  // What the person allows.
  await waitFor('site', /^Page \/$/, [/^Try again$/]);
  await waitFor('no Firebase project, no token', /^Device null$/);
  await waitFor('nothing allowed yet', /^Notifications false, full screen (true|false), rings false$/);
  await tap('ask for notifications', /^Ask for notifications$/);
  await tap('Android asks', /^Allow$/);
  await waitFor('notifications allowed', /^Notifications true, full screen true/);
  await tap('full screen setting', /^Full screen setting$/);
  await waitFor('Android\'s own setting', /full.?screen/i);
  await screenshot('1-full-screen-setting');
  await adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await waitFor('back in the app', /^Page \/$/);
  await adb('shell', 'locksettings', 'set-pin', PIN);
  // Android picks a new phone's ringtone in its own time after the first start. Before that every call is silent.
  await until('the phone has a ringtone', async () => (await ask('settings get system ringtone')).trim().startsWith('content:'), 180_000);

  // Answered, through the unlock.
  const one = await ringLocked('1');
  await waitFor('the caller', /^Sam$/);
  await screenshot('2-ringing-locked');
  must('one ringing notification', (await notifications()).ringing === 1);
  await until('the ringtone plays', ringtone, 5000);
  await until('it asks once a second', () => one.said.length >= 5, 15_000);
  const gaps = one.said.slice(1).map((word, i) => word.at - one.said[i]!.at);
  must('the phone asks about once a second', gaps.every((gap) => gap > 800 && gap < 2500), gaps);
  must('with the ring\'s secret and one id', one.said.every((word) => word.secret === 'secret-1' && word.phone === one.said[0]!.phone));
  await tap('answer', /^Answer$/);
  await until('the server hears the answer', () => told(one).includes('answered'), 5000);
  await until('the ringtone stops', async () => !(await ringtone()) && (await notifications()).ringing === 0, 5000);
  await pinAsked('Android asks for the unlock');
  await screenshot('3-unlock');
  await enterPin();
  await waitFor('the call\'s page', /^Page \/call\/1$/);
  await screenshot('4-answered');
  must('the phone is unlocked, with the app in front', !(await locked()) && (await activityInFront()).startsWith(`${APP_ID}/.MainActivity`));
  must('one word said: answered', told(one).join() === 'answered', told(one));

  // Declined.
  const two = await ringLocked('2');
  await waitFor('ringing', /^Decline$/);
  await tap('decline', /^Decline$/);
  say(`declined: the ring is gone after ${await until('declined', async () => (await notifications()).ringing === 0 && (await activityInFront()) !== SCREEN, SOON_MS)} ms`);
  await until('the server hears it', () => told(two).join() === 'declined', 5000);
  must('a declined call leaves no notification', (await notifications()).missed === 0);

  // The caller gives up.
  const three = await ringLocked('3');
  three.over = { missed: true };
  say(`given up: the ring is gone after ${await until('given up', async () => (await notifications()).ringing === 0 && (await activityInFront()) !== SCREEN, SOON_MS)} ms`);
  await until('one missed call', async () => (await notifications()).missed === 1, 5000);
  must('a call the caller gave up on says nothing to the server', told(three).length === 0, told(three));
  await adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP');
  // The window in front alone: every window would count the closed notification list.
  await waitFor('the locked screen shows it', /^You missed call 3\.$/);
  await screenshot('5-missed-locked');

  // Dealt with elsewhere.
  const four = await ringLocked('4');
  four.over = { missed: false };
  await until('answered elsewhere', async () => (await notifications()).ringing === 0, SOON_MS);
  must('a call answered elsewhere leaves no notification of its own', (await notifications()).missed === 1);

  // Nobody answers, and the server never says it is over.
  const five = await ringLocked('5');
  const rang = await until('nobody answers', async () => (await notifications()).ringing === 0, 60_000);
  must('it stops by itself after 45 seconds', rang > 38_000 && rang < 50_000, rang);
  await until('two missed calls, one each', async () => (await notifications()).missed === 2, 5000);
  must('and says nothing to the server', told(five).length === 0, told(five));

  // The unlock put off, then asked for again.
  await ringLocked('6');
  await tap('answer 6', /^Answer$/);
  await pinAsked('Android asks for the unlock of call 6');
  await adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await waitFor('still waiting', /^Unlock your phone to join$/);
  await screenshot('6-unlock-put-off');
  // On the word under the button, 62dp below its middle, which takes the tap as the button does.
  const again = await waitFor('unlock', /^Unlock$/);
  const density = Number(/(\d+)\s*$/.exec(await adb('shell', 'wm', 'density'))?.[1]) / 160;
  await adb('shell', 'input', 'tap', String(again.x), String(Math.round(again.y + 62 * density)));
  await pinAsked('Android asks again');
  await enterPin();
  await waitFor('the page of call 6', /^Page \/call\/6$/);

  // In use, with the app closed.
  await close();
  const seven = await push('7');
  await waitFor('a call over what the person is doing', /^Incoming video call$/, [], true);
  await screenshot('7-ringing-unlocked');
  must('the call\'s screen does not take a phone in use', (await activityInFront()) !== SCREEN);
  await tap('decline it there', /^Decline$/, [], true);
  await until('declined in the notification', async () => (await notifications()).ringing === 0, SOON_MS);
  await until('and told', () => told(seven).join() === 'declined', 5000);
  await push('8');
  await tap('answer in the notification', /^Answer$/, [], true);
  await waitFor('the page of call 8', /^Page \/call\/8$/);

  // Rung with no service, and the app's process ended meanwhile: Decline and Answer start the app again, and end it.
  for (const [id, button] of [['13', /^Decline$/], ['14', /^Answer$/]] as const) {
    await close();
    const from = logLength();
    await push(id, 'Sam', true);
    await waitForLog(`call ${id} rings with no service`, new RegExp(`ringing with no service.*\\(${id}\\)`), from);
    await adb('shell', 'run-as', APP_ID, 'kill', '-9', await processOf(APP_ID));
    await until(`call ${id}'s app is gone`, async () => !(await processOf(APP_ID)), 5000);
    must(`call ${id} rings on without it`, (await notifications()).ringing === 1);
    await tap(`end call ${id}`, button, [], true);
    await until(`call ${id} stops`, async () => (await notifications()).ringing === 0, 5000);
  }

  // A second call meanwhile, and the same call twice.
  await close();
  const nine = await push('9');
  await until('call 9 rings', async () => (await notifications()).ringing === 1, 15_000);
  await push('9');
  await push('10');
  await until('the other call is missed', async () => (await notifications()).missed === 3, 5000);
  must('and the first still rings, once', (await notifications()).ringing === 1);
  nine.over = { missed: false };
  await until('call 9 is over', async () => (await notifications()).ringing === 0, SOON_MS);

  // A missed call's notification opens the app's first page.
  await adb('shell', 'cmd', 'statusbar', 'expand-notifications');
  await tap('a missed call', /^You missed call 10\.$/, [/^Calls Fixture$/, /^Expand$/]);
  await waitFor('the first page', /^Page \/$/);

  // A phone left alone for long, whose network Android has cut off.
  await close();
  await lock();
  await adb('shell', 'dumpsys', 'battery', 'unplug');
  await adb('shell', 'dumpsys', 'deviceidle', 'force-idle');
  const dozing = await push('11');
  await until('a dozing phone rings', async () => (await notifications()).ringing === 1, 15_000);
  await until('and asks the server', () => dozing.said.length >= 13, 30_000);
  dozing.over = { missed: false };
  await until('and stops for it', async () => (await notifications()).ringing === 0, SOON_MS);
  await adb('shell', 'dumpsys', 'deviceidle', 'unforce');
  await adb('shell', 'dumpsys', 'battery', 'reset');

  // Notifications off: nothing Android would show, said in the log.
  await adb('shell', 'pm', 'revoke', APP_ID, 'android.permission.POST_NOTIFICATIONS');
  const from = logLength();
  await push('12');
  await waitForLog('notifications off', /notifications are off for this app.*\(12\)/, from);

  must('no log line holds a secret', !/secret-\d/.test(logSince(0).split('\n').filter((line) => line.includes('[calls]')).join('\n')));
  must('nothing of the app crashed', !new RegExp(`FATAL EXCEPTION[\\s\\S]{0,200}${APP_ID}`).test(logSince(0)));
  say('passed');
} catch (e) {
  failed = e;
  say(`the screen: ${JSON.stringify((await screen().catch(() => [])).map((piece) => piece.text).slice(0, 30))}`);
} finally {
  await end(/\[calls\]|FATAL EXCEPTION/, failed, Boolean(process.env.ANDROID_E2E_KEEP));
  server.stop(true);
}
if (failed) {
  console.error(`[android-calls-e2e] failed: ${failed instanceof Error ? failed.message : String(failed)}`);
  process.exit(1);
}
