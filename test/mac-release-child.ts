// The release as a process of its own, for the tests that stop it with a signal:
//   bun test/mac-release-child.ts <app folder>             prints the folder its files go up from, then waits at gh's upload
//   bun test/mac-release-child.ts <app folder> notarize    prints the folder of the App Store Connect key's file, then
//                                                          waits in Tauri's build, as it waits on Apple's notarizing
//   bun test/mac-release-child.ts <app folder> windows     prints "waiting" while it waits for the Windows run, and
//                                                          "cancelled <id>" when it cancels that run
// and waits until it is stopped. It is never itself a test.
import { dirname } from 'node:path';
import { DEVELOPER_ID_IDENTITIES, macRunner } from './mac-release-stand-in.ts';
import { release } from '../tauri/mac-release/release.ts';

const [app, mode] = process.argv.slice(2);
if (!app) throw new Error('usage: <app folder> [notarize|windows]');
// The timer keeps the process waiting, as a real release's running program would: Bun 1.5 ends a program whose top-level
// await nothing can settle, with exit code 13, before the test's signal comes. Bun 1.4 waits with or without it.
const hold = () => new Promise<never>(() => void setInterval(() => {}, 60_000));
const windows = {
  watch: () => {
    console.log('waiting');
    return hold();
  },
  cancel: (command: string[]) => {
    console.log(`cancelled ${command[3]}`);
    return { code: 0, out: '', stdout: '', stderr: '', timedOut: false };
  },
};
const stand = macRunner(
  app,
  mode === 'windows'
    ? { windows }
    : mode === 'notarize'
    ? {
        identities: DEVELOPER_ID_IDENTITIES,
        build: (_command, options) => {
          console.log(dirname(options.env!.APPLE_API_KEY_PATH!));
          return hold();
        },
      }
    : {
        publish: (command) => {
          const asset = command[command.length - 1]!;
          console.log(asset.slice(0, asset.lastIndexOf('/')));
          return hold();
        },
      },
);
// The app's folder is the home, so the release's sweep of Xcode's build folders never reaches the real ones.
const code = await release({ cwd: app, run: stand.run, env: { PATH: '/usr/bin:/bin', HOME: app }, arch: 'arm64', print: () => {}, output: () => {} });
process.exit(code);
