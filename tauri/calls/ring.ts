/*
 * The push that rings a phone, as an app's server writes it and the phone reads it.
 */
import { RING_KEYS } from './names';

/** One call's ring. Its size is Apple's to limit: a call push takes 5 KB. */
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

const pathOf = (address: string) => {
  const url = new URL(address, 'https://app.example.com');
  return `${url.pathname}${url.search}${url.hash}`;
};

/**
 * The push's JSON: the ring beside an empty `aps`. The two addresses go as a path, query and fragment, since the phone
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
