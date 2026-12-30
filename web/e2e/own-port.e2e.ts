// The browser tests' server takes a port of its own and says which. The script used to find a free port, let it go and pass
// it on, and another program could take it in the second before the server did; one that took a connection and never
// answered kept Playwright waiting its whole minute, and no browser test ran (reproduced after the night of 2026-12-30).
// Here such a program holds a port the server is offered the old way. It opens no page.
import { expect, test } from '@playwright/test';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { type AddressInfo, createServer, type Socket } from 'node:net';
import config from './playwright.config.ts';

/** What Playwright waits for the server to print, with the port in it, from the configuration itself. */
function awaitedLine(): RegExp {
  const server = config.webServer;
  const line = server && !Array.isArray(server) ? server.wait?.stdout : undefined;
  if (!line) throw new Error('playwright.config.ts waits for no line from the server');
  return line;
}

/** Resolves with the port in the line Playwright waits for, or rejects with the server's output when it ends first. */
function portSaid(server: ChildProcess): Promise<number> {
  const line = awaitedLine();
  return new Promise((resolve, reject) => {
    let output = '';
    const heard = (chunk: Buffer) => {
      output += chunk;
      const said = line.exec(output);
      if (said) resolve(Number(said.groups!.e2e_port));
    };
    server.stdout!.on('data', heard);
    server.stderr!.on('data', heard);
    server.once('exit', () => reject(new Error(`the server ended before it said its port:\n${output}`)));
  });
}

const connections: Socket[] = [];
const silent = createServer((connection) => connections.push(connection));
let server: ChildProcess | undefined;
// Here rather than in the test, which a server that never says its port would end at its time limit.
test.afterAll(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const ended = once(server, 'exit');
    server.kill('SIGKILL');
    await ended;
  }
  for (const connection of connections) connection.destroy();
  silent.close();
});

test('the server comes up on a port of its own while a program that never answers holds the one it was offered', async () => {
  silent.listen(0, '127.0.0.1');
  await once(silent, 'listening');
  const held = (silent.address() as AddressInfo).port;

  server = spawn('bun', ['serve.ts'], {
    cwd: import.meta.dirname,
    env: { ...process.env, E2E_PORT: String(held), PORT: String(held) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const port = await portSaid(server);
  expect(port).not.toBe(held);
  const page = await fetch(`http://localhost:${port}/`);
  expect(page.status).toBe(200);
  expect(await page.text()).toContain('<div id="root">');
  expect(connections).toHaveLength(0);
});
