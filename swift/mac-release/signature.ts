/*
 * The update key's half of a Sparkle release: an Ed25519 key kept as Sparkle's own `generate_keys` keeps one, the base64
 * of its 32-byte seed, with the public key as `SUPublicEDKey` takes it, the base64 of its 32 bytes; and the signature
 * Sparkle checks an update archive against, plain Ed25519 over the archive's bytes, in base64. Everything happens in
 * this process, so the key reaches no other program's arguments and no file.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';

/** The DER that wraps an Ed25519 seed as a PKCS#8 private key, which Node imports a bare seed through. */
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
/** The DER that wraps a raw Ed25519 public key as SubjectPublicKeyInfo. */
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** The private key for a seed in base64, or null when it is not 32 bytes. */
function privateKey(seed: string): KeyObject | null {
  const bytes = Buffer.from(seed.trim(), 'base64');
  if (bytes.length !== 32) return null;
  return createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, bytes]), format: 'der', type: 'pkcs8' });
}

/** Whether `seed` is a key this module can sign with: the base64 of 32 bytes. */
export function isSeed(seed: string): boolean {
  return privateKey(seed) !== null;
}

/** A new key: its seed and its public key, both in base64. */
export function newKey(): { seed: string; publicKey: string } {
  const { privateKey: made } = generateKeyPairSync('ed25519');
  const der = made.export({ format: 'der', type: 'pkcs8' });
  const seed = der.subarray(der.length - 32).toString('base64');
  return { seed, publicKey: publicKeyOf(seed)! };
}

/** The public key for a seed, as `SUPublicEDKey` holds it, or null for a seed that is not 32 bytes. */
export function publicKeyOf(seed: string): string | null {
  const key = privateKey(seed);
  if (!key) return null;
  const der = createPublicKey(key).export({ format: 'der', type: 'spki' });
  return der.subarray(der.length - 32).toString('base64');
}

/** The archive's signature, as an appcast's `sparkle:edSignature` holds it. */
export function signArchive(bytes: Uint8Array, seed: string): string {
  const key = privateKey(seed);
  if (!key) throw new Error('the update key is not the base64 of a 32-byte Ed25519 seed');
  return sign(null, bytes, key).toString('base64');
}

/** Whether `signature` is the public key's for these bytes, as Sparkle checks it. */
export function signatureHolds(bytes: Uint8Array, signature: string, publicKey: string): boolean {
  const raw = Buffer.from(publicKey, 'base64');
  if (raw.length !== 32) return false;
  const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
  return verify(null, bytes, key, Buffer.from(signature, 'base64'));
}
