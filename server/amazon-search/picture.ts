// The address of a search result's picture, from the id readSearch gives. It imports nothing, so a page can use it in its
// browser bundle: index.ts beside it reads pages with happy-dom, which a page never needs.

/** Whether some text is a picture's id: letters, digits, +, - and _ alone, so it can never change the address it is put in. */
export function isPictureId(id: string): boolean {
  return /^[A-Za-z0-9+_-]+$/.test(id);
}

/**
 * The address of a picture on Amazon's picture server, its longest side `size` pixels. It throws on an id or a size not of
 * that shape, so no address from an Amazon page is ever put into an app's own.
 */
export function pictureUrl(id: string, size: number): string {
  if (!isPictureId(id)) throw new Error(`Not the id of an Amazon picture: ${JSON.stringify(id)}`);
  if (!Number.isSafeInteger(size) || size < 1) throw new Error(`Not a picture size in whole pixels: ${size}`);
  return `https://m.media-amazon.com/images/I/${id}._AC_UL${size}_.jpg`;
}
