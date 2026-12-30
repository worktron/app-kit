// A run of `app-kit people` from serve to record: a small clinic of this test's own, played by two people in one shared day,
// each at a hidden browser of their own. A program named claude stands in for Claude Code, so no model is called, and acts
// for each person through the one command their brief gives. What a person's file or a record may hold is a unit test,
// test/people.test.ts.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { gitEnvironment } from '../people/checkout.ts';

const COMMAND = join(import.meta.dirname, '../../bin/app-kit.ts');
// Each case takes a browser and some twenty runs of a command, which a busy machine can take any time over; each ends when the
// run it waits for does.
test.describe.configure({ timeout: 0 });

// The front desk's screen has two lists that scroll by themselves, side by side, and a page that does not. Zed is at the
// bottom of the left one. The doctor sees who is checked in when their page loads.
const SERVER = `
const here = []
let invited = false
const patients = ['Ana', ...Array.from({ length: 40 }, (_, index) => 'Patient ' + (index + 1)), 'Zed']
const list = (id, rows) => '<div id="' + id + '" style="flex:1;overflow-y:auto">' + rows.join('') + '</div>'
const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => {
  const { pathname } = new URL(request.url)
  // An invitation that works once and leads into the app: opened again, it would show in what the app holds.
  if (pathname === '/invitation') { if (invited) here.push('Invited twice'); invited = true; return Response.redirect('/', 302) }
  if (pathname === '/here') return Response.json(here)
  if (pathname === '/check-in') { here.push(await request.text()); return new Response('ok') }
  const who = /person=([\\w-]+)/.exec(request.headers.get('cookie') ?? '')?.[1]
  const rows = patients.map((name) => '<p><button onclick="fetch(\\'/check-in\\', { method: \\'POST\\', body: \\'' + name + '\\' }).then(() => (this.textContent = \\'' + name + ' is in\\'))">Check in ' + name + '</button></p>')
  const body = !who || (who === 'front-desk' && pathname === '/desk') ? '<div style="display:flex;height:100vh">' + list('patients', rows) + list('rooms', patients.map((name) => '<p>Room of ' + name + '</p>')) + '</div>' : who === 'doctor' ? '<h1>' + (here.join(' and ') || 'Nobody') + ' here</h1>' : '<h1>Who are you?</h1>'
  return new Response('<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0">' + body, { headers: { 'content-type': 'text/html' } })
} })
console.log('ready http://127.0.0.1:' + server.port)
`;

const PEOPLE = `export default {
  app: 'Clinic',
  serve: ['bun', 'server.ts'],
  minutes: 30,
  pictureAfter: [50, 100],
  truth: async ({ address }) => (await fetch(address + '/here')).json(),
  people: {
    'front-desk': { persona: '.claude/personas/front-desk.md', cookies: [{ name: 'person', value: 'front-desk' }], link: '/desk' },
    doctor: { persona: '.claude/personas/doctor.md', cookies: [{ name: 'person', value: 'doctor' }], link: '/invitation', tasks: { 1: { after: { person: 'front-desk', task: 1 } }, 2: { after: { person: 'front-desk', task: 2 } } } },
  },
}
`;

// All a project has to supply: its people, their tasks and the command that serves its app.
const PEOPLE_ALONE = `export default {
  app: 'Clinic',
  serve: ['bun', 'server.ts'],
  people: {
    'front-desk': { persona: '.claude/personas/front-desk.md' },
    doctor: { persona: '.claude/personas/doctor.md', tasks: { 1: { after: { person: 'front-desk', task: 1 } }, 2: { after: { person: 'front-desk', task: 2 } } } },
  },
}
`;

// The shortest day at it: the front desk checks Ana in, and everyone says how each of their tasks went.
const SHORT_DAY = `#!/usr/bin/env bun
import { readFileSync, writeFileSync } from 'node:fs'
const command = /^(\\/\\S+) act\\.json$/m.exec(await Bun.stdin.text())[1]
const act = async (one) => { writeFileSync('act.json', JSON.stringify(one)); return new Response(Bun.spawn([command, 'act.json'], { stdout: 'pipe', stderr: 'inherit' }).stdout).text() }
const print = (line) => console.log(JSON.stringify(line))
const thought = { lastTap: 'It did what I asked.', sure: 4, confusion: 'none' }
const file_path = /: (\\/\\S+\\.png)$/m.exec(await act({ do: 'start' }))[1]
print({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'look', name: 'Read', input: { file_path } }] } })
print({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'look', is_error: false }] } })
if (readFileSync('persona.md', 'utf8').includes('front desk')) await act({ do: 'tap', words: 'Check in Ana' })
await act({ do: 'finish', answer: 'The first is done.', why: 'The screen says so.', ...thought })
await act({ do: 'finish', answer: 'The second is done.', why: 'The screen says so.', ...thought })
await act({ do: 'report', problems: [], instead: 'Yes, it is quick.' })
print({ type: 'result', subtype: 'success', is_error: false, result: 'That was my day.' })
`;

// Stands in for Claude Code. It is started in a person's folder with their brief on its standard input, and everything it
// does there goes through the command the brief names. The doctor's shell cuts that command off twice while they wait.
const CLAUDE = `#!/usr/bin/env bun
import { readFileSync, writeFileSync } from 'node:fs'
const command = /^(\\/\\S+) act\\.json$/m.exec(await Bun.stdin.text())[1]
const who = readFileSync('persona.md', 'utf8').includes('doctor') ? 'doctor' : 'front-desk'
const lines = (person) => { try { return readFileSync('../../' + person + '/acts.jsonl', 'utf8').trim().split('\\n').map((line) => JSON.parse(line)) } catch { return [] } }
const until = async (person, found) => { while (!lines(person).some(found)) await Bun.sleep(20) }
const said = []
writeFileSync('../started.json', JSON.stringify({ frontDesk: lines('front-desk').map(({ task, act }) => [task, act?.do]), args: process.argv.slice(2), key: process.env.ANTHROPIC_API_KEY ?? null }))
const thought = { lastTap: 'It did what I asked.', sure: 4, confusion: 'none' }
const run = (act) => { writeFileSync('act.json', JSON.stringify(act)); return Bun.spawn([command, 'act.json'], { stdout: 'pipe', stderr: 'inherit' }) }
const act = async (one) => { said.push(await new Response(run(one).stdout).text()); writeFileSync('../said.json', JSON.stringify(said)) }
const cutOffOnce = async (one, found) => { const running = run(one); await until(who, found); running.kill('SIGKILL'); await running.exited }
// As Claude Code prints it when the person opens the picture the command named.
const look = () => { const file_path = /: (\\/\\S+\\.png)$/m.exec(said.at(-1))?.[1]; readFileSync(file_path); for (const [type, part] of [['assistant', { type: 'tool_use', id: 'look', name: 'Read', input: { file_path } }], ['user', { type: 'tool_result', tool_use_id: 'look', is_error: false }]]) console.log(JSON.stringify({ type, message: { content: [part] } })) }
const end = (reply) => console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: reply }))
const finish = { do: 'finish', answer: 'Ana is here.', why: 'The screen says so.', ...thought }
await act({ do: 'start' })
look()
if (who === 'front-desk') {
  await act({ do: 'tap', words: 'Check in Ana' })
  await act({ do: 'finish', answer: 'Ana is in.', why: 'It says so.', ...thought })
  // Not before the doctor's command was cut off while they waited, and what they sent again came too early as well.
  if (process.env.ENDS_EARLY !== 'on') await until('doctor', ({ refused }) => refused?.includes('while they waited'))
  // Still on the page they were sent, so that is the one it opens again.
  await act({ do: 'reopen' })
  await act({ do: 'tap', words: 'Check in Patient 1', ...thought })
  await act({ do: 'scroll', to: 'bottom', ...thought })
  await act({ do: 'tap', words: 'Check in Zed', ...thought })
  await act({ do: 'finish', answer: 'Zed is in.', why: 'It says so.', ...thought })
  await act({ do: 'report', problems: [{ what: 'Zed was far down the list.', picture: '005.png', effect: 'annoyed' }], instead: 'Yes, it is quick.' })
} else {
  if (process.env.ENDS_EARLY === 'on') { end('I had enough.'); process.exit(0) }
  // On the screen only when the app was opened as their day began, after Ana was checked in.
  await act({ do: 'tap', words: 'Ana here' })
  await cutOffOnce(finish, ({ task, act }) => task === 1 && act?.do === 'finish')
  await cutOffOnce(finish, ({ refused }) => refused?.includes('while they waited'))
  // Their next task comes to nobody. They end the last one again, in other words and then in the same.
  await until('doctor', ({ task, begins }) => task === 2 && begins)
  await act({ ...finish, answer: 'Ana is still here.' })
  await act(finish)
  await act({ do: 'reopen' })
  await act({ do: 'finish', answer: 'Zed is here too.', why: 'The screen says so.', ...thought })
  await act({ do: 'report', problems: [], instead: 'Yes, I would.' })
}
end('I am ' + who + '.')
`;

// A shop with one thing to buy, whose way to pay sends the browser on to another site, and whose people file fails to read
// the cart once, just after the first thing went into it. The purchase is in the cart before the tap that made it returns.
const SHOP = `
const cart = []
const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => {
  const { pathname } = new URL(request.url)
  if (pathname === '/cart') { if (request.method === 'POST') cart.push(await request.text()); return Response.json(cart) }
  if (pathname === '/pay') return Response.redirect(process.env.PAYMENT_SITE, 302)
  // The way in goes through a sign-in on another site.
  if (pathname === '/welcome') console.log('opened by their link')
  if (pathname === '/welcome') return Response.redirect(process.env.PAYMENT_SITE + 'sign-in', 302)
  if (pathname === '/logo') return Response.redirect(process.env.PAYMENT_SITE + 'logo.png', 302)
  return new Response('<!doctype html><body><img src="/logo"><img src="https://pictures.example.com/tea.png"><h1>Shop</h1><script>const buy = () => { const order = new XMLHttpRequest(); order.open(\\'POST\\', \\'/cart\\', false); order.send(\\'Green tea\\') }</script><button onclick="buy()">Buy green tea</button><form onsubmit="buy(); return false"><input placeholder="A note"><input type="submit" value="Order green tea"></form><p><a href="/pay">Pay now</a></p>', { headers: { 'content-type': 'text/html' } })
} })
console.log('ready http://127.0.0.1:' + server.port)
`;
const SHOPPERS = `let opening = 0
let failed = false
const tea = { name: 'Green tea', as: 'Green tea, 20 bags' }
export default {
  app: 'Shop',
  serve: ['bun', 'server.ts'],
  minutes: 30,
  pictureAfter: [50, 100],
  designer: true,
  // A mistake in either costs that page or picture alone.
  outside: async (url, { address }) => { if (url.pathname !== '/sign-in') throw new Error('no such page'); return '<a href="' + address + '">Go to the shop</a>' },
  picture: () => { throw new Error('no such picture') },
  truth: async ({ address }) => {
    // Asked before their first act, then once their first page is open.
    opening += 1
    if (opening === 2) throw new Error('the cart could not be read yet')
    const cart = await (await fetch(address + '/cart')).json()
    if (cart.length > 0 && !failed) { failed = true; throw new Error('the cart could not be read') }
    return cart
  },
  buying: { things: () => [{ name: tea.name, as: [tea.as] }], tapped: (label) => (/^(Buy|Order) green tea$/.test(label) ? [tea] : []), got: (cart) => cart.map(() => tea) },
  people: { shopper: { persona: '.claude/personas/shopper.md', link: '/welcome' } },
}
`;
const SHOPPER = `#!/usr/bin/env bun
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const end = (reply) => console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: reply }))
if (existsSync('pictures.md')) { writeFileSync('problems.json', JSON.stringify([{ what: 'Nothing says what tea costs.', words: 'Buy green tea', picture: /shopper-[0-9a-z-]+[.]png/.exec(readFileSync('pictures.md', 'utf8'))[0], effect: 'hesitated' }])); end('Not yet.'); process.exit(0) }
const command = /^(\\/\\S+) act\\.json$/m.exec(await Bun.stdin.text())[1]
const said = []
const act = async (one) => { writeFileSync('act.json', JSON.stringify(one)); said.push(await new Response(Bun.spawn([command, 'act.json'], { stdout: 'pipe', stderr: 'inherit' }).stdout).text()) }
const thought = { lastTap: 'It did what I asked.', sure: 4, confusion: 'none' }
await act({ do: 'start' })
// Their first screen could not be shown, so it comes with their next act.
await act({ do: 'start' })
const file_path = /: (\\/\\S+\\.png)$/m.exec(said[1])[1]
for (const [type, part] of [['assistant', { type: 'tool_use', id: 'look', name: 'Read', input: { file_path } }], ['user', { type: 'tool_result', tool_use_id: 'look', is_error: false }]]) console.log(JSON.stringify({ type, message: { content: [part] } }))
await act({ do: 'reopen' })
await act({ do: 'tap', words: 'Go to the shop', ...thought })
const decide = (buy) => act({ do: 'decide', things: [{ thing: 'green tea', getting: 'one box of it', buy, why: 'We may be out of it.' }] })
// Until the browser is there, the words of a page are not on the screen, and a tap on them is refused and costs nothing.
const tapOnceThere = async (words) => {
  for (let tries = 0; tries < 100; tries += 1) {
    await act({ do: 'tap', words, ...thought })
    if (!said.at(-1).startsWith('Nothing was done: nothing on the screen says')) return
  }
  throw new Error(said.at(-1))
}
await tapOnceThere('Buy green tea')
const refusals = [said.at(-1)]
const refused = async (one) => { await act({ ...one, ...thought }); refusals.push(said.at(-1)) }
await refused({ do: 'tap', words: 'Order green tea' })
await act({ do: 'tap', words: 'A note', ...thought })
await refused({ do: 'press', key: 'Enter' })
await decide('no')
await refused({ do: 'tap', words: 'Buy green tea' })
await refused({ do: 'press', key: 'Enter' })
await decide('yes')
await act({ do: 'press', key: 'Enter', ...thought })
writeFileSync('../told.json', JSON.stringify({ first: said[1], refusals, bought: said.at(-1) }))
await act({ do: 'wait', seconds: 1, ...thought })
await act({ do: 'tap', words: 'Pay now', ...thought })
await tapOnceThere('Another website opened here. This copy goes no further.')
await act({ do: 'back', ...thought })
await act({ do: 'finish', answer: 'I bought the tea.', why: 'It is in the cart.', ...thought })
await act({ do: 'report', problems: [], instead: 'Yes, it is quick.' })
end('I am the shopper.')
`;

type Line = { at: string; task: number; act?: { do: string }; refused?: string; failed?: string; begins?: string; handoff?: object; truth?: string[]; buys?: string[]; tapped?: string; onApp?: boolean; later?: string[]; refusedRequests?: string[]; decisions?: { name: string }[] };

const CLINIC = {
  server: SERVER,
  people: PEOPLE,
  claude: CLAUDE,
  personas: {
    'front-desk': 'You run the front desk.\n\n## Scenarios\n\n1. Ana has come in. Check her in.\n2. Zed is here as well.\n',
    doctor: 'You are the doctor.\n\n## Scenarios\n\n1. Who is here for you?\n2. Someone else came in. Who?\n',
  },
};

/** A project with an origin that has its commit, a stand-in claude, and a run folder, all in one new folder. */
function make({ server, people, claude, personas }: { server: string; people: string; claude: string; personas: Record<string, string> }) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'people-')));
  const project = join(folder, 'project');
  mkdirSync(join(project, '.claude/personas'), { recursive: true });
  writeFileSync(join(project, 'server.ts'), server);
  writeFileSync(join(project, 'people.ts'), people);
  for (const [name, persona] of Object.entries(personas)) writeFileSync(join(project, `.claude/personas/${name}.md`), persona);
  const bin = join(folder, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), claude);
  chmodSync(join(bin, 'claude'), 0o755);
  const git = (...args: string[]) => {
    const done = spawnSync('git', ['-c', 'user.name=app', '-c', 'user.email=app@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: project, env: gitEnvironment() as NodeJS.ProcessEnv, encoding: 'utf8' });
    if (done.status !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr}`);
    return done.stdout.trim();
  };
  git('init', '-q', '--bare', '-b', 'main', join(folder, 'origin.git'));
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'the app');
  git('remote', 'add', 'origin', join(folder, 'origin.git'));
  git('push', '-q', 'origin', 'main');
  return { project, bin, run: join(folder, 'run'), commit: git('rev-parse', 'HEAD') };
}

const serving = new Set<ChildProcess>();
test.afterEach(async () => {
  for (const child of serving) if (child.exitCode === null) await new Promise((ended) => child.once('exit', ended).kill('SIGTERM'));
  serving.clear();
});

/** Serves a project's people and gives a way to run the command's other parts, once it is ready. */
async function serve({ project, bin, run }: ReturnType<typeof make>, more: Record<string, string> = {}) {
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, ANTHROPIC_API_KEY: 'not to be used', ...more };
  const child = spawn('bun', [COMMAND, 'people', 'serve', join(project, 'people.ts'), run], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  serving.add(child);
  let printed = '';
  const ended = new Promise<number | null>((done) => child.once('exit', done));
  const address = await new Promise<string>((ready, failed) => {
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        printed += chunk;
        const at = /^ready (\S+)$/m.exec(printed)?.[1];
        if (at) ready(at);
      });
    }
    void ended.then(() => failed(new Error(`serve ended before it was ready: ${printed}`)));
  });
  const people = (...args: string[]) =>
    new Promise<{ code: number | null; out: string }>((done) => {
      const command = spawn('bun', [COMMAND, 'people', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      for (const stream of [command.stdout, command.stderr]) stream.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
      command.once('close', (code) => done({ code, out }));
    });
  return { address, ended, people };
}

const record = (run: string, who: string) => readFileSync(join(run, who, 'acts.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Line);

test('two people share one day: one waits for the other past a cut-off, a list scrolls by itself, and the whole run is recorded', async () => {
  const made = make(CLINIC);
  const { project, run, commit } = made;
  const { address, ended, people } = await serve(made);
  const started = await people('start', run);
  expect(started, started.out).toMatchObject({ code: 0 });

  // Everyone is done, so the app is stopped with nothing left behind.
  expect(await ended).toBe(0);
  await expect(fetch(address)).rejects.toThrow();

  // The doctor's agent was started only once the first task of theirs could come, with no key to bill.
  const doctorStarted = JSON.parse(readFileSync(join(run, 'doctor/started.json'), 'utf8')) as { frontDesk: unknown[]; args: string[]; key: string | null };
  expect(doctorStarted.frontDesk).toContainEqual([1, 'finish']);
  expect(doctorStarted.key).toBeNull();
  expect(doctorStarted.args).toContain(`Bash(${run}/doctor/act *)`);

  // Told the task again rather than ending one they never saw, and once more with the first act in it.
  const said = JSON.parse(readFileSync(join(run, 'doctor/said.json'), 'utf8')) as string[];
  expect(said[0]).toMatch(/^Task 1: Who is here for you\?\nPicture of your computer: \/\S+\/doctor\/agent\/001\.png\n/);
  expect(said[1]).toMatch(/^Picture of your computer: /);
  for (const again of [said[2], said[3]]) expect(again).toContain('Nothing was done: this task is new, and you have done nothing in it yet. Task 2: Someone else came in. Who?');
  expect(said[4]).toMatch(/^Picture of your computer: [^]*\nTask 2: Someone else came in\. Who\?\n/);
  expect(said[5]).toContain('That was your last task.');

  // Each task ended once, and each handoff says which task let it come and what the app held then. Zed could be checked in
  // only once the front desk's own list had scrolled, under the tap before it.
  const doctor = record(run, 'doctor');
  expect(doctor.filter(({ act }) => act?.do === 'finish').map(({ task }) => task)).toEqual([1, 2]);
  expect(doctor.filter(({ handoff }) => handoff).map(({ task, handoff, truth }) => ({ task, handoff, truth }))).toEqual([
    { task: 1, handoff: { person: 'front-desk', task: 1, ended: 'finish' }, truth: ['Ana'] },
    { task: 2, handoff: { person: 'front-desk', task: 2, ended: 'finish' }, truth: ['Ana', 'Patient 1', 'Zed'] },
  ]);
  // They were in the app by then, so opening it again left their invitation alone.
  expect(doctor.find(({ act }) => act?.do === 'reopen')?.later).toEqual(['Ana', 'Patient 1', 'Zed']);
  expect(readdirSync(join(run, 'doctor/agent')).filter((name) => !/^\d+(-later)?\.png$|^act\.json$/.test(name)).sort()).toEqual(['how-to-act.md', 'persona.md']);
  expect(readFileSync(join(run, 'doctor/agent/persona.md'), 'utf8')).toBe('You are the doctor.\n');

  expect(await people('findings', run)).toMatchObject({ code: 0, out: expect.stringContaining('1 finding in ') });
  expect(await people('findings', run, '--check')).toMatchObject({ code: 1 });
  expect(await people('record', run)).toMatchObject({ code: 1 });
  expect(existsSync(join(project, '.claude/plans'))).toBe(false);
  const findings = join(run, 'findings.md');
  writeFileSync(findings, readFileSync(findings, 'utf8').replace(/ {2}\|$/m, ' ticket long-list |'));
  expect(await people('findings', run, '--check')).toMatchObject({ code: 0 });
  expect(await people('record', run)).toMatchObject({ code: 0 });
  expect(readFileSync(join(project, '.claude/plans/ai-tester-runs.md'), 'utf8')).toContain(
    `Commit: ${commit}\nPeople: front-desk 5 acts, doctor 2 acts\nFindings: 1: 1 ticket\n- annoyed · front-desk · Zed was far down the list. · ticket long-list\nTook: `,
  );
});

test('a project that supplies only its people, their tasks and its serve command has a whole shared day played and recorded', async () => {
  const made = make({ ...CLINIC, people: PEOPLE_ALONE, claude: SHORT_DAY });
  const { ended, people } = await serve(made);
  const started = await people('start', made.run);
  expect(started, started.out).toMatchObject({ code: 0 });
  expect(await ended).toBe(0);

  // Each of the doctor's tasks came only once the front desk's of the same number had ended.
  const days = ['front-desk', 'doctor'].map((who) => record(made.run, who));
  expect(days.map((lines) => lines.filter(({ act }) => act?.do === 'finish').map(({ task }) => task))).toEqual([[1, 2], [1, 2]]);
  for (const task of [1, 2]) {
    const ending = days[0]!.find((line) => line.act?.do === 'finish' && line.task === task)!;
    const handoff = days[1]!.find((line) => line.handoff && line.task === task)!;
    const begins = days[1]!.find((line) => line.begins && line.task === task)!;
    expect(handoff.handoff).toEqual({ person: 'front-desk', task, ended: 'finish' });
    expect([ending.at, handoff.at, begins.at].toSorted()).toEqual([ending.at, handoff.at, begins.at]);
  }

  expect(await people('findings', made.run)).toMatchObject({ code: 0 });
  expect(await people('record', made.run)).toMatchObject({ code: 0 });
  expect(readFileSync(join(made.project, '.claude/plans/ai-tester-runs.md'), 'utf8')).toContain(`Commit: ${made.commit}\nPeople: front-desk 1 act, doctor 0 acts\nFindings: 0\nTook: `);
});

test('when someone ends without handing in their report the run stops for everyone and writes no record', async () => {
  const made = make(CLINIC);
  const { project, run } = made;
  const { ended, people } = await serve(made, { ENDS_EARLY: 'on' });
  const started = await people('start', run);
  expect(started, started.out).toMatchObject({ code: 1 });
  // They came only once the front desk had ended the task theirs waits for.
  expect(record(run, 'doctor')[0]).toMatchObject({ task: 1, handoff: { person: 'front-desk', task: 1, ended: 'finish' } });
  expect(started.out).toContain('doctor did not get to the end: they ended without handing in what stood in their way, on task 1 of 2. The run stops here and writes no record.');
  expect(await ended).toBe(0);
  expect((await people('start', run)).out).toContain('a run is never carried on');
  expect(await people('record', run)).toMatchObject({ code: 1, out: expect.stringContaining('No record is written: ') });
  expect(existsSync(join(project, '.claude/plans'))).toBe(false);
});

test('a redirect never leaves the app, nothing is bought unasked, and an act whose picture fails is not done twice', async () => {
  let reached = 0;
  const site = createServer((_, answer) => {
    reached += 1;
    answer.end('A real payment page');
  });
  await new Promise<void>((listening) => site.listen(0, '127.0.0.1', listening));
  const { port } = site.address() as { port: number };
  try {
    const made = make({ server: SHOP, people: SHOPPERS, claude: SHOPPER, personas: { shopper: 'You need tea.\n\n## Scenarios\n\n1. Buy tea and pay for it.\n' } });
    const { ended, people } = await serve(made, { PAYMENT_SITE: `http://127.0.0.1:${port}/` });
    const started = await people('start', made.run);
    expect(started, started.out).toMatchObject({ code: 0 });
    expect(await ended).toBe(0);
    expect(reached).toBe(0);

    const told = JSON.parse(readFileSync(join(made.run, 'shopper/told.json'), 'utf8')) as { first: string; refusals: string[]; bought: string };
    // The way in led to the page in the other site's place, and so did opening the app again from there.
    expect(told.first).toMatch(/\nTask 1: Buy tea and pay for it\.\nPicture of your computer: /);
    // A failed first screen was shown again, and their link, which can work only once, was not opened for it a second time.
    expect(readFileSync(join(made.run, 'serve.log'), 'utf8').match(/opened by their link/g)).toHaveLength(2);
    // By a button, a form's button and Enter in the form's box alike.
    expect(told.refusals).toHaveLength(5);
    for (const refusal of told.refusals.slice(0, 3)) expect(refusal).toContain('Nothing was done: first say, with a "decide", whether you would really buy this: Green tea.');
    for (const refusal of told.refusals.slice(3)) expect(refusal).toContain('Nothing was done: that would buy Green tea, to which you said "no".');
    expect(told.bought).toContain('That was done, but no picture of it could be taken. Before you do it again, do a "wait"');

    // The tap on the words of the page in the payment site's place was done, so they were on the screen, and going back from
    // it was one step. The tea went into the cart once.
    const lines = record(made.run, 'shopper');
    expect(lines.flatMap(({ decisions }) => decisions ?? []).map(({ name }) => name)).toEqual(['Green tea', 'Green tea']);
    expect(lines.find(({ begins }) => begins)).toMatchObject({ onApp: false });
    expect(lines.filter(({ act, refused }) => act && !refused).map(({ act, buys, failed, onApp, later, tapped }) => ({ do: act!.do, buys, failed: failed !== undefined, onApp: tapped === 'Pay now' || tapped === 'Go to the shop' ? 'on its way' : onApp, later }))).toEqual([
      { do: 'start', failed: false },
      { do: 'reopen', buys: [], failed: false, onApp: false, later: [] },
      { do: 'tap', buys: [], failed: false, onApp: 'on its way', later: [] },
      { do: 'tap', buys: [], failed: false, onApp: true, later: [] },
      { do: 'press', buys: ['Green tea'], failed: true },
      { do: 'wait', buys: [], failed: false, onApp: true, later: ['Green tea'] },
      { do: 'tap', buys: [], failed: false, onApp: 'on its way', later: ['Green tea'] },
      { do: 'tap', buys: [], failed: false, onApp: false, later: ['Green tea'] },
      { do: 'back', buys: [], failed: false, onApp: true, later: ['Green tea'] },
      { do: 'finish', failed: false },
      { do: 'report', failed: false },
    ]);
    expect([...new Set(lines.flatMap(({ refusedRequests }) => refusedRequests ?? []))].toSorted()).toEqual([`http://127.0.0.1:${port}/logo.png`, 'https://pictures.example.com/tea.png']);
    expect((await people('findings', made.run)).out).toContain('2 findings in ');
    expect(readFileSync(join(made.run, 'findings.md'), 'utf8')).toContain('| hesitated | the designer | Nothing says what tea costs. |');
  } finally {
    await new Promise((closed) => site.close(closed));
  }
});
