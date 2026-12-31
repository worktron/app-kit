// The app-kit command: its usage on no arguments or asking for help, wrong usage exiting 2, and its version with the
// commit it runs from. The extension commands themselves are tested beside the extension part.
import { expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import packageJson from '../package.json';

const run = (...args: string[]) => runFrom(join(import.meta.dir, '..'), ...args);
const runFrom = (kit: string, ...args: string[]) => {
  const done = Bun.spawnSync(['bun', join(kit, 'bin/app-kit.ts'), ...args], { stdout: 'pipe', stderr: 'pipe' });
  // Bun gives a signal only when one ended the program, so a normal exit's result has none to compare.
  return { code: done.exitCode, signal: done.signalCode, out: done.stdout.toString(), err: done.stderr.toString() };
};

test('no arguments, help, -h and --help print the usage with its exit codes, and exit 0', () => {
  for (const args of [[], ['help'], ['-h'], ['--help']]) {
    const { code, out } = run(...args);
    expect(code).toBe(0);
    expect(out).toContain('extension copy <folder>');
    expect(out).toContain('Exit codes: 0 done; 1 the command failed; 2 wrong usage');
  }
});

test('an unknown part, a part with no command, a command missing its argument or given one too many prints the usage to stderr and exits 2, loading no part', () => {
  // Run from a kit that holds only the command and its shared command-line file: wrong usage that loaded any part
  // would fail to find it and exit 1. Each run is then about as quick as Bun's own start, which on a busy machine is
  // what keeps these runs inside the test's time.
  const cache = join(import.meta.dir, '../node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const kit = mkdtempSync(join(cache, 'app-kit-usage-'));
  try {
    for (const path of ['bin', 'command-line', 'package.json']) cpSync(join(import.meta.dir, '..', path), join(kit, path), { recursive: true });
    wrongUsage(kit);
  } finally {
    rmSync(kit, { recursive: true, force: true });
  }
});

const wrongUsage = (kit: string) => {
  for (const args of [['bogus'], ['extension'], ['extension', 'bogus'], ['extension', 'copy'], ['extension', 'copy', 'kit', 'extra'], ['extension', 'id', '.', 'extra'], ['extension', 'listing', 'a', 'b'], ['extension', 'listing', '--bogus'], ['--version', 'extra'], ['help', 'extra'], ['apple-tv'], ['apple-tv', 'bogus'], ['apple-tv', 'check', 'unit', 'extra'], ['apple-tv', 'check', '--stand-in'], ['apple-tv', 'check', '--setting', 'NOT A SETTING'], ['apple-tv', 'check', '--stand-in', 'a.ts', '--stand-in', 'b.ts'], ['apple-tv', 'check', '--commit-setting', 'X'], ['apple-tv', 'install', '--stand-in', 'a.ts'], ['apple-tv', 'install', '--commit-setting', '1BAD'], ['apple-tv', 'install', 'Den', 'Lounge'], ['iphone'], ['iphone', 'run'], ['iphone', 'run', 'tablet'], ['iphone', 'run', 'sim', 'udid', 'extra'], ['iphone', 'run', 'phone', '--udid'], ['iphone-simulator'], ['iphone-simulator', 'quiet'], ['iphone-simulator', 'quiet', 'udid', 'extra'], ['iphone-simulator', 'quiet', '--downloads'], ['iphone-simulator', 'for-checkout'], ['iphone-simulator', 'for-checkout', 'Den', 'extra'], ['iphone-simulator', 'for-checkout', 'Den', '--device-type'], ['iphone', 'run', 'phone', '--downloads'], ['iphone-simulator', 'keep'], ['iphone-simulator', 'keep', 'udid', '0'], ['iphone-simulator', 'keep', 'udid', 'ten'], ['iphone-simulator', 'keep', 'udid', '5', 'extra'], ['iphone-simulator', 'watch', 'udid', '--every'], ['iphone-simulator', 'shut-down-idle', '--udid'], ['iphone-simulator', 'shut-down-idle', 'udid', 'extra'], ['icons'], ['icons', 'draw', '--web', 'public'], ['icons', 'render'], ['icons', 'render', 'design/icon'], ['icons', 'render', '--web'], ['icons', 'render', 'a', 'b', '--web', 'public'], ['icons', 'render', '--web', 'public', '--web', 'other'], ['icons', 'render', '--extension', 'icons', '--toolbar-color', 'grey'], ['icons', 'render', '--web', 'public', '--toolbar-color', '#1f1f1f'], ['icons', 'render', '--web', 'public', '--size', '64']]) {
    const { code, signal, out, err } = runFrom(kit, ...args);
    // In words, since a diff of the result leaves out the arguments, which did not change. A run with no exit code
    // and no signal is the fault .claude/plans/usage-exit-code.md hunts: keep its log and bring it there.
    const ended = `app-kit ${args.join(' ')} ended with ${code === null ? 'no exit code' : `exit code ${code}`} and ${signal ? `signal ${signal}` : 'no signal'}; stderr: ${err}; see .claude/plans/usage-exit-code.md`;
    expect({ code, out }, ended).toEqual({ code: 2, out: '' });
    expect(err).toContain('app-kit <part> <command>');
  }
};

test('a wrong-usage run that does not exit 2 says its arguments, its signal and its stderr', () => {
  // A stand-in command that prints and then ends on a signal, as the run the plan note hunts ended with no exit code.
  const cache = join(import.meta.dir, '../node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const kit = mkdtempSync(join(cache, 'app-kit-signalled-'));
  try {
    mkdirSync(join(kit, 'bin'));
    writeFileSync(join(kit, 'bin/app-kit.ts'), "process.stderr.write('stand-in stderr\\n', () => process.kill(process.pid, 'SIGTERM'));\n");
    expect(() => wrongUsage(kit)).toThrow('app-kit bogus ended with no exit code and signal SIGTERM; stderr: stand-in stderr\n; see .claude/plans/usage-exit-code.md');
  } finally {
    rmSync(kit, { recursive: true, force: true });
  }
});

test('keep for a Simulator app-kit holds no time for says so and exits 1', () => {
  const cache = join(import.meta.dir, '../node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const state = mkdtempSync(join(cache, 'app-kit-keep-'));
  try {
    const done = Bun.spawnSync(['bun', join(import.meta.dir, '../bin/app-kit.ts'), 'iphone-simulator', 'keep', 'NO-SUCH-UDID'], {
      env: { ...process.env, XDG_STATE_HOME: state },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(done.exitCode).toBe(1);
    // A terminal's FORCE_COLOR can color the line; the words are what is checked.
    expect(done.stderr.toString()).toContain('[iphone-simulator] NO-SUCH-UDID is not booted, and app-kit holds no shut-down time for it');
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});

test('keep moves the shut-down time of a Simulator app-kit holds, and says when', () => {
  const cache = join(import.meta.dir, '../node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const state = mkdtempSync(join(cache, 'app-kit-keep-'));
  try {
    const folder = join(state, 'app-kit/simulators');
    mkdirSync(folder, { recursive: true });
    // This test's own process stands for the watcher, alive, so the command starts no other.
    const held = { udid: 'HELD-UDID', name: 'Sample App', checkout: state, until: Date.now(), runPid: process.pid, watcherPid: process.pid, booted: true };
    writeFileSync(join(folder, 'HELD-UDID.json'), JSON.stringify(held));
    const before = Date.now();
    const done = Bun.spawnSync(['bun', join(import.meta.dir, '../bin/app-kit.ts'), 'iphone-simulator', 'keep', 'HELD-UDID', '5'], {
      env: { ...process.env, XDG_STATE_HOME: state },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(done.exitCode).toBe(0);
    expect(done.stdout.toString()).toMatch(/^\[iphone-simulator\] "Sample App" \(HELD-UDID\) shuts down at \d\d:\d\d, in 5 minutes\n$/);
    const until = (JSON.parse(readFileSync(join(folder, 'HELD-UDID.json'), 'utf8')) as { until: number }).until;
    expect(until).toBeGreaterThanOrEqual(before + 5 * 60_000);
    expect(until).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});

test("for-checkout prints the udid alone on standard output, for a script's udid=$(...), and asks simctl for the device it names", () => {
  const cache = join(import.meta.dir, '../node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const state = mkdtempSync(join(cache, 'app-kit-for-checkout-'));
  const UDID = '00000000-0000-0000-0000-00000000F001';
  try {
    // A stand-in xcrun that lists what it made, with simctl's notice on standard error as it prints one.
    const xcrun = join(state, 'xcrun');
    writeFileSync(
      xcrun,
      `#!/bin/sh
echo "$*" >> "${state}/calls"
case "$2 $3" in
  'list devicetypes') cat "${join(import.meta.dir, 'fixtures/iphone-simulator/simctl-devicetypes.json')}" ;;
  list*) if [ -f "${state}/made" ]; then echo '{"devices":{"iOS":[{"name":"Den tests","udid":"${UDID}","state":"Shutdown"}]}}'; else echo '{"devices":{}}'; fi ;;
  create*) touch "${state}/made"; echo 'No runtime specified, using the newest' >&2; echo '${UDID}' ;;
esac
`,
      { mode: 0o755 },
    );
    const ask = (...args: string[]) => {
      const done = Bun.spawnSync(['bun', join(import.meta.dir, '../bin/app-kit.ts'), 'iphone-simulator', 'for-checkout', ...args], {
        env: { ...process.env, XDG_STATE_HOME: state, PATH: `${state}:${process.env.PATH}` },
        stdout: 'pipe',
        stderr: 'pipe',
      });
      return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
    };
    const first = ask('Den tests', '--device-type', 'iPad (A16)');
    expect({ code: first.code, out: first.out }).toEqual({ code: 0, out: `${UDID}\n` });
    expect(first.err).toContain(`[iphone-simulator] made the Simulator "Den tests" (${UDID})`);
    expect(ask('Den tests', '--device-type', 'iPad (A16)')).toMatchObject({ code: 0, out: `${UDID}\n` });
    expect(readFileSync(join(state, 'calls'), 'utf8').split('\n').filter((line) => line.startsWith('simctl create'))).toEqual(['simctl create Den tests com.apple.CoreSimulator.SimDeviceType.iPad-A16']);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});

test('--downloads reaches the quiet step, and iphone run sim takes it and --device-type', () => {
  const cache = join(import.meta.dir, '../node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const state = mkdtempSync(join(cache, 'app-kit-downloads-'));
  // A made-up udid whose services file, under /private/var/tmp for a real one, lands in this test's own folder.
  const UDID = `x/../../../..${state}/device`;
  const downloadsOff = () => (JSON.parse(readFileSync(join(state, 'device/disabled.plist'), 'utf8')) as Record<string, boolean>)['com.apple.mobileassetd'];
  try {
    writeFileSync(join(state, 'xcrun'), `#!/bin/sh\necho '{"devices":{"iOS":[{"name":"Den","udid":"${UDID}","state":"Shutdown","dataPath":"${state}"}]}}'\n`, { mode: 0o755 });
    writeFileSync(join(state, 'system_profiler'), "#!/bin/sh\necho '{}'\n", { mode: 0o755 });
    // The file stays JSON: converting it to JSON prints it, and to XML leaves it.
    writeFileSync(join(state, 'plutil'), '#!/bin/sh\nfor last; do :; done\nif [ "$2" = json ]; then cat "$last"; fi\n', { mode: 0o755 });
    const ask = (...args: string[]) => {
      const done = Bun.spawnSync(['bun', join(import.meta.dir, '../bin/app-kit.ts'), ...args], { cwd: state, env: { ...process.env, HOME: state, PATH: `${state}:${process.env.PATH}` }, stdout: 'pipe', stderr: 'pipe' });
      return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
    };
    expect(ask('iphone-simulator', 'quiet', UDID).out).toContain('wallpaper, widgets and downloads switched off for its boot');
    expect(downloadsOff()).toBe(true);
    expect(ask('iphone-simulator', 'quiet', UDID, '--downloads').out).toContain('downloads on');
    expect(downloadsOff()).toBe(false);
    // Taken as the option, before or after a udid, never as the udid: the run gets as far as finding no app here. Its
    // home is this folder, since a run first sweeps the home's Xcode build folders.
    for (const args of [['--downloads'], [UDID, '--downloads'], ['--downloads', UDID], ['--device-type', 'iPad (A16)'], ['--device-type', 'iPad (A16)', '--downloads']])
      expect(ask('iphone', 'run', 'sim', ...args)).toMatchObject({ code: 1, err: expect.stringContaining('no src-tauri/tauri.conf.json') });
    // A kind with no name, a udid beside a kind, or a kind for a phone is wrong usage, said before any build.
    const usage = expect.stringContaining('iphone run sim [<udid> | --device-type <type>]');
    for (const args of [['sim', '--device-type'], ['sim', '--device-type', '--downloads'], ['sim', UDID, '--device-type', 'iPad (A16)'], ['phone', '--device-type', 'iPad (A16)']])
      expect(ask('iphone', 'run', ...args)).toMatchObject({ code: 2, err: usage });
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});

test('--version prints the version and the commit this checkout is at', () => {
  const head = Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD'], { stdout: 'pipe' }).stdout.toString().trim();
  expect(run('--version')).toEqual({ code: 0, signal: undefined, out: `app-kit ${packageJson.version} (${head})\n`, err: '' });
});

test("installed in an app's checkout, --version names the commit the app's bun.lock pinned, never the app's own", () => {
  // An app's checkout holding the kit as GitHub installs it: the files, with no checkout of the kit's own, and the
  // lockfile line Bun writes for it. It is made under node_modules/.cache, never the system temp folder: Bun looks in
  // every folder above a script it runs, and a temp folder holding enough entries made that look take minutes.
  const cache = join(import.meta.dir, '../node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const app = mkdtempSync(join(cache, 'app-kit-command-'));
  try {
    const git = (...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=app', '-c', 'user.email=app@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: app });
    git('init', '-q');
    git('commit', '-q', '--allow-empty', '-m', 'the app');
    const kit = join(app, 'node_modules/app-kit');
    for (const path of ['bin', 'command-line', 'extension', 'look', 'icons', 'tauri/iphone-run', 'tauri/iphone-simulator', 'tauri/mac-release', 'tauri/testflight', 'tauri/apple-token.ts', 'tauri/build-env.ts', 'tauri/state.ts', 'web/drive.ts', 'server/google', 'package.json']) cpSync(join(import.meta.dir, '..', path), join(kit, path), { recursive: true });
    expect(runFrom(kit, '--version').out).toBe(`app-kit ${packageJson.version} (commit unknown: no checkout of its own and no bun.lock naming it)\n`);
    writeFileSync(join(app, 'bun.lock'), `{\n  "packages": {\n    "app-kit": ["app-kit@github:worktron/app-kit#1ce3152", {}, "worktron-app-kit-1ce3152", "sha512-x"],\n  }\n}\n`);
    expect(runFrom(kit, '--version')).toEqual({ code: 0, signal: undefined, out: `app-kit ${packageJson.version} (1ce3152)\n`, err: '' });
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});
