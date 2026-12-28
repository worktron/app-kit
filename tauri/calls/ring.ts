/*
 * The push that rings a phone, as an app's server writes it and the phone reads it.
 */
import { RING_KEYS } from './names';

/** One call's ring. Its size is Apple's and Google's to limit: a call push takes 5 KB, and Firebase's message 4 KB. */
export type Ring = {
  /** The call's id. A second push for a call that is ringing does not ring again. */
  call: string;
  /** The caller's name, as the phone shows it. */
  name: string;
  /** The page an answer opens: a path on the app's site, such as `/call/<id>`. */
  address: string;
  /**
   * The path the phone asks about the ring, such as `/api/ring/<id>`: `POST { secret, phone }` once a second while it
   * rings, with no sign-in, answered `{ ringing, missed }` (README's "Calls").
   */
  ring: string;
  /** What the phone proves the ring with, good for this one ring. */
  secret: string;
  /** The words of the notification a missed call leaves. */
  missed: { title: string; body: string };
};

/**
 * An address as a path, query and fragment. The web's URL keeps some characters as they are that Java's on the phone
 * refuses, such as `{` and `|` in a query, or a `%` that starts no code, so those are written as codes: the page reads
 * the same.
 */
const pathOf = (address: string) => {
  const url = new URL(address, 'https://app.example.com');
  const written = (part: string) => part.replace(/[^\w\-.~!$&'()*+,;=:@/?%]/g, encodeURIComponent).replace(/%(?![\da-f]{2})/gi, '%25');
  return `${written(url.pathname)}${written(url.search)}${url.hash && `#${written(url.hash.slice(1))}`}`;
};

/**
 * The data of the message that rings an Android phone: the same ring, flat, with the missed call's words as JSON text,
 * since Firebase carries only text.
 */
export function ringData(ring: Ring): Record<string, string> {
  return {
    [RING_KEYS.call]: ring.call,
    [RING_KEYS.name]: ring.name,
    [RING_KEYS.address]: pathOf(ring.address),
    [RING_KEYS.ring]: pathOf(ring.ring),
    [RING_KEYS.secret]: ring.secret,
    [RING_KEYS.missed]: JSON.stringify({ [RING_KEYS.title]: ring.missed.title, [RING_KEYS.body]: ring.missed.body }),
  };
}

/**
 * The iPhone push's JSON: the ring beside an empty `aps`. The two addresses go as a path, query and fragment, since the phone
 * takes only pages of its shell's own site.
 */
export function ringPayload(ring: Ring): string {
  return JSON.stringify({
    aps: {},
    [RING_KEYS.call]: ring.call,
    [RING_KEYS.name]: ring.name,
    [RING_KEYS.address]: pathOf(ring.address),
    [RING_KEYS.ring]: pathOf(ring.ring),
    [RING_KEYS.secret]: ring.secret,
    [RING_KEYS.missed]: { [RING_KEYS.title]: ring.missed.title, [RING_KEYS.body]: ring.missed.body },
  });
}
