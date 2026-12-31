import { expect, test } from 'bun:test';
import { sealer } from '../server/sealed';

const SECRET = Buffer.alloc(32, 7).toString('base64');
const OTHER = Buffer.alloc(32, 9).toString('base64');

test('a sealed secret opens again with the same sealing secret, and never reads as itself', async () => {
  const sealing = await sealer(SECRET);
  for (const plain of ['made-up-key', '', 'Zoë, 7 o’clock 🎂']) {
    const sealed = await sealing.seal(plain);
    if (plain) expect(sealed).not.toContain(plain);
    expect(sealed).not.toContain(Buffer.from(plain || 'nothing').toString('base64'));
    expect(await sealing.open(sealed)).toBe(plain);
  }
});

test('a text sealed before this moved into the kit still opens', async () => {
  // Made by the first app's own copy of this code, with this made-up sealing secret.
  expect(await (await sealer(SECRET)).open('v1.qOooQKx3vb/vMeqN.FK0Z59rvjBRrPrIIsTXCDXNVyzYGe51TBnpd')).toBe('made-up-key');
});

test('another sealing secret cannot open it, nor this one once it was changed, and the refusal quotes nothing', async () => {
  const sealing = await sealer(SECRET);
  const sealed = await sealing.seal('made-up-key');
  const [version, nonce, body] = sealed.split('.');
  const changed = Buffer.from(body!, 'base64');
  changed[0]! ^= 1;
  const refused = [
    [await sealer(OTHER), sealed],
    [sealing, [version, nonce, changed.toString('base64')].join('.')],
  ] as const;
  // One at a time: started together, the second can be refused before anything here waits for it, which fails the run.
  for (const [opener, text] of refused) {
    const error: unknown = await opener.open(text).catch((e: unknown) => e);
    if (!(error instanceof Error)) throw new Error('it opened');
    expect(error.message).toBe('This was sealed with another secret, or changed since');
  }
});

test('sealing one secret twice gives two different texts', async () => {
  const sealing = await sealer(SECRET);
  expect(await sealing.seal('made-up-key')).not.toBe(await sealing.seal('made-up-key'));
});

test('a sealing secret of the wrong size is refused at once, and so is a text nothing sealed', async () => {
  await expect(sealer(Buffer.alloc(16).toString('base64'))).rejects.toThrow(/32 bytes/);
  const sealing = await sealer(SECRET);
  const sealed = await sealing.seal('made-up-key');
  for (const text of ['not sealed', '', `${sealed}.more`, `${sealed}\n`, `${sealed}=`, `${sealed}==`, sealed.replace('v1.', 'v2.'), sealed.replace('v1.', 'v1.!')]) {
    await expect(sealing.open(text)).rejects.toThrow(/not sealed by this app/);
  }
});
