// `apple-tv check` as a process of its own, for the test that stops it as Ctrl-C does:
//   bun test/apple-tv-check-child.ts <app folder> <temporary folder> <marker>
// The tests hang, after printing a line with the marker, with the Simulator made and booted. The Simulator's tools are
// answered in the run, and on PATH (the test's stand-in xcrun) for the signal handler's shut-down. It is never itself a test.
import { checkAppleTv } from '../swift/apple-tv/check.ts';
import { runCommand, type RunResult } from '../command-line/run.ts';

const [app, tmp, marker] = process.argv.slice(2) as [string, string, string];
const UDID = '00000000-0000-0000-0000-00000000C001';
const answered = (out = ''): Promise<RunResult> => Promise.resolve({ code: 0, out, stdout: out, stderr: '', timedOut: false });

const code = await checkAppleTv({
  folder: app,
  only: 'unit',
  tmp,
  env: { PATH: '/usr/bin:/bin', HOME: tmp },
  quiet: () => ({ code: 0, line: '(silent)' }),
  run: (command, options) => {
    const line = command.join(' ');
    if (line === 'xcrun simctl list devices -j') return answered('{"devices":{}}');
    if (line === 'xcrun simctl list runtimes available -j') return answered('{"runtimes":[{"identifier":"com.apple.CoreSimulator.SimRuntime.tvOS-27-2","platform":"tvOS","version":"27.2"}]}');
    if (line.startsWith('xcrun simctl create')) return answered(`${UDID}\n`);
    if (line.startsWith('xcrun simctl spawn')) return runCommand(['sleep', '600'], options);
    // The tests' output goes to build/test.log, so the line the test waits for is printed here.
    if (command[0] === 'xcodebuild') {
      const hanging = runCommand(['bash', '-c', `sleep 600; echo "${marker}"`], options);
      console.log(`hanging ${marker}`);
      return hanging;
    }
    return answered();
  },
});
process.exit(code);
