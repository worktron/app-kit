// A server whose stop waits for a background job, run in its own process by server-start.test.ts. Its clock moves only
// when the test says so, a line at a time on stdin: "after 10000" moves it on and runs what is due, "finish" ends the job.
import { appServer, listen } from '../server/start';

let now = 0;
let due: { at: number; run: () => void }[] = [];
performance.now = () => now;
globalThis.setTimeout = ((run: () => void, ms = 0) => {
  const timer = { at: now + ms, run };
  due.push(timer);
  return timer;
}) as unknown as typeof setTimeout;
globalThis.clearTimeout = ((timer: unknown) => {
  due = due.filter((one) => one !== timer);
}) as typeof clearTimeout;

let finish = () => {};
const job = new Promise<void>((resolve) => (finish = resolve));

listen(appServer({ service: 'server-stop-child' }), {
  port: 0,
  hostname: '127.0.0.1',
  onStop: async () => {
    console.log('waiting for the job');
    await job;
    console.log('the job finished');
  },
});
// After listen's own handlers, so its answer to a signal is made before the test reads that the signal came.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => console.log(`${signal} came`));
console.log('ready');

for await (const line of console) {
  if (line === 'finish') finish();
  const moved = /^after (\d+)$/.exec(line);
  if (moved) {
    now += Number(moved[1]);
    const ready = due.filter((timer) => timer.at <= now);
    due = due.filter((timer) => timer.at > now);
    for (const timer of ready) timer.run();
    // Said a turn later, once whatever the timers let go has run.
    setImmediate(() => console.log(`the clock says ${now}`));
  }
}
