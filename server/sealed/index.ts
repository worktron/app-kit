/**
 * Seals a secret before an app saves it, such as a Google refresh token or a bank's key, so the database, its backups and
 * anyone who can only read it hold nothing usable. The sealing secret that opens them stays out of the database: in the
 * server's settings and in 1Password. No message here ever quotes a saved secret or the sealing secret.
 */
export interface Sealer {
  /** A different text each time, even for the same secret, so two rows never show they hold the same one. */
  seal(plain: string): Promise<string>;
  /** Throws when the text was not sealed with this sealing secret, or was changed since. */
  open(sealed: string): Promise<string>;
}

// AES-256-GCM, written as v1.<nonce>.<what it sealed>, both in base64. Apps have rows in this form, so it never changes:
// another form takes another version, and this one still opens.
const VERSION = 'v1';
const base64 = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString('base64');
/** The bytes of a field, or null for anything but the one way `base64` writes them: Buffer alone reads past stray characters and padding. */
const fieldBytes = (field: string | undefined) => {
  const bytes = Buffer.from(field ?? '', 'base64');
  return bytes.length > 0 && base64(bytes) === field ? bytes : null;
};

/** A sealer from 32 random bytes written in base64, as `openssl rand -base64 32` prints them. */
export async function sealer(secret: string): Promise<Sealer> {
  const raw = Buffer.from(secret, 'base64');
  if (raw.length !== 32) throw new Error('The sealing secret must be 32 bytes, written in base64');
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(plain) {
      const nonce = crypto.getRandomValues(new Uint8Array(12));
      const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, new TextEncoder().encode(plain));
      return `${VERSION}.${base64(nonce)}.${base64(sealed)}`;
    },
    async open(text) {
      const [version, first, second, ...more] = text.split('.');
      const nonce = fieldBytes(first);
      const sealed = fieldBytes(second);
      if (version !== VERSION || !nonce || !sealed || more.length > 0) throw new Error('This was not sealed by this app');
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, sealed).catch(() => {
        throw new Error('This was sealed with another secret, or changed since');
      });
      return new TextDecoder().decode(plain);
    },
  };
}
