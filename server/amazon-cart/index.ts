// Reading one store's Amazon cart page: the page's HTML goes in and the cart's lines come out. Below it, reading a product's
// page into the request that adds one to a cart (addRequest), Amazon's answer to a grocery add (readGroceryAddAnswer), and
// what regular Amazon asks for a product (productPrice). Nothing here fetches or sends; whoever holds the page, such as a
// person's own browser, hands it over as text.
//
// A page that is not that store's cart throws NotTheCart instead of reading as an empty cart, so a caller never takes a
// sign-in page, a blocked request or another store's cart for a cart emptied. Each store's cart is known by a mark
// recorded on real pages (test/fixtures/amazon-cart/README.md says which, and what is not yet known):
// - a grocery store's cart page (Amazon Fresh, Whole Foods Market) is one expanded grocery cart,
//   #sc-expanded-cart-localmarket, whose checkout box carries the store's brand id as data-brand-id. Regular Amazon's
//   cart page shows the grocery carts too, collapsed, each with its own checkout box, so only the expanded one counts.
// - regular Amazon's cart page has its active cart, #sc-active-cart. A signed-out page has one too, empty, so a page
//   whose header says "Hello, sign in" throws first.
// A cart whose count Amazon gives as more than none, with no line the reader knows, throws too: its lines changed shape.
//
// A grocery cart's subtotal and free-delivery amount are read only inside its own expanded cart's checkout box, never
// page-wide: regular Amazon's page carries each collapsed grocery cart's box with the same ids and classes.
import { dollars, onePriceCents, parse, shownSignedOut, STORES, storeOfBrand, textOf, type Store } from '../amazon-orders/index';

export type CartLine = { asin: string; name: string; price: number | null; quantity: number; lineId: string };

export type Cart = {
  store: Store;
  lines: CartLine[];
  /**
   * Amazon's own count of the items in this store's cart ("Subtotal (13 items)"), or the sum of the lines' quantities
   * when the page shows none. Amazon's count can differ from that sum: it counted 13 for 11 grocery lines.
   */
  items: number;
  /** The cart's address, where the person checks out. */
  url: string;
  /**
   * A grocery cart's subtotal in dollars, after Amazon's item discounts, as its checkout box shows it ("Subtotal (3
   * items): $9.35"). null when the box shows none, as on an empty cart, and always null for regular Amazon, whose
   * subtotal has not been recorded. Optional only so carts built outside readCart still type; readCart always gives it.
   */
  subtotal?: number | null;
  /**
   * A grocery cart's free delivery: the subtotal it starts at and whether this cart has reached it. null when the checkout
   * box shows no free-delivery amount, when the amount and the cart's subtotal disagree with the box's progress, and
   * always for regular Amazon. Optional only so carts built outside readCart still type; readCart always gives it.
   */
  freeDelivery?: FreeDelivery | null;
};

/** The subtotal a grocery cart's delivery is free from, and whether the cart has reached it. */
export type FreeDelivery = { at: number; reached: boolean };

/**
 * Why a page is not known to be the store's cart: `signed-out` when Amazon showed it to someone not signed in,
 * `may-be-empty` for a grocery store's cart page with no checkout box and no cart line on it, which may be that
 * store's cart with nothing in it (no empty grocery cart has been recorded to tell), and `not-this-cart` for anything
 * else, such as another store's cart, a page that refuses automated requests, or a change at Amazon.
 */
export type NotTheCartKind = 'signed-out' | 'may-be-empty' | 'not-this-cart';

/** Thrown by readCart for a page that is not known to be the store's cart. The message is the reason, fit for a log. */
export class NotTheCart extends Error {
  override name = 'NotTheCart';
  constructor(
    readonly store: Store,
    readonly kind: NotTheCartKind,
    message: string,
  ) {
    super(message);
  }
}

/** The path on amazon.com of one store's cart page. */
export function cartPath(store: Store): string {
  return STORES[store].grocery ? `/cart/localmarket?almBrandId=${STORES[store].brandId}` : '/gp/cart/view.html';
}

/** "13", or "Subtotal (13 items):", as 13, or null. */
function itemCount(text: string | null | undefined): number | null {
  const found = text?.match(/^(\d+)$/)?.[1] ?? text?.match(/\((\d+) items?\)/)?.[1];
  return found === undefined ? null : Number(found);
}

/** How far, in points of percent, a short bar may be from the subtotal's share of the amount: Amazon may round it. */
const BAR_SLACK = 2;

/**
 * A grocery checkout box's free delivery, or null unless its numbers agree. The box shows the amount beside a progress
 * bar, with "Nice! You get FREE delivery" once it is full. Only a full bar has been recorded, so the amount shown beside a
 * short bar could be the cart's progress or the dollars still to go rather than the amount. A full bar counts when the
 * amount is at or below the subtotal. A short bar counts only when the amount is above the subtotal, the bar is the
 * subtotal's share of the amount (within BAR_SLACK), and the bar is not also the subtotal's share of the subtotal plus the
 * amount, as it would be if the amount were the dollars still to go: for a small cart the two readings give nearly the
 * same bar and cannot be told apart. Anything else gives null rather than a wrong amount.
 */
function freeDeliveryOf(box: Element, subtotal: number | null): FreeDelivery | null {
  const threshold = box.querySelector('.sc-fresh-delivery-threshold');
  if (!threshold || subtotal === null) return null;
  const at = dollars(textOf(threshold.querySelector('.sc-localmarket-progress-subtotal')));
  const percentage = threshold.querySelector('[data-progress-percentage]')?.getAttribute('data-progress-percentage')?.trim() ?? '';
  if (at === null || !/^\d+(\.\d+)?$/.test(percentage)) return null;
  const bar = Number(percentage);
  if (bar >= 100) return at <= subtotal ? { at, reached: true } : null;
  const fits = (amount: number) => Math.abs((subtotal / amount) * 100 - bar) <= BAR_SLACK;
  return at > subtotal && fits(at) && !fits(subtotal + at) ? { at, reached: false } : null;
}

/**
 * Whether a signed-in page that shows no open cart of the grocery store may be its cart, empty: it has the frame of a
 * grocery cart page (#sc-cart-above-actions, on every one recorded and on no regular cart page), no open grocery cart with
 * a checkout box, and no cart line, of this store or another, that is not saved for later. A page that shows lines is a
 * cart, so never an empty one.
 */
function mayBeEmpty(doc: DocumentFragment): boolean {
  return (
    !!doc.querySelector('#sc-cart-above-actions') &&
    !doc.querySelector('#sc-expanded-cart-localmarket [data-brand-id]') &&
    !doc.querySelector('[data-itemid]:not([data-itemtype="saved"])')
  );
}

/**
 * The active lines of one store's cart and Amazon's count of its items. "Buy it again" suggestions, saved-for-later
 * items and the other stores' carts on the same page are not lines. Throws NotTheCart for a page that is not this
 * store's cart, with the kind `may-be-empty` for a grocery cart page that may be that cart with nothing in it. A grocery
 * cart also gives its subtotal and free delivery, each null when its checkout box does not show it plainly; regular
 * Amazon's gives null for both.
 */
export function readCart(html: string, store: Store): Required<Cart> {
  const doc = parse(html);
  if (shownSignedOut(doc))
    throw new NotTheCart(store, 'signed-out', `Amazon showed the ${store} cart page to someone not signed in`);
  const { brandId, grocery } = STORES[store];
  let lines: Element[];
  let counted: number | null;
  let subtotal: number | null = null;
  let freeDelivery: FreeDelivery | null = null;
  if (grocery) {
    if (mayBeEmpty(doc))
      throw new NotTheCart(store, 'may-be-empty', `The ${store} cart page shows no checkout box and no cart line, so the cart may be empty`);
    const cart = doc.querySelector('#sc-expanded-cart-localmarket');
    if (!cart) throw new NotTheCart(store, 'not-this-cart', `The page has no grocery cart open, so it is not the ${store} cart`);
    const box = cart.querySelector('[data-brand-id]');
    const shown = box?.getAttribute('data-brand-id');
    if (!box || !shown) {
      // No grocery cart without one has been recorded. One with no cart line may be empty, which threw above.
      throw new NotTheCart(store, 'not-this-cart', `The page's grocery cart has no checkout box naming its store, so it cannot be told to be the ${store} cart`);
    }
    if (shown !== brandId) throw new NotTheCart(store, 'not-this-cart', `The page is the ${storeOfBrand(shown) ?? `brand ${shown}`} cart, not the ${store} cart`);
    lines = [...cart.querySelectorAll(`[data-itemtype="active"][data-itemid][data-localmarket-brand="${brandId}"]`)];
    counted = itemCount(box.getAttribute('data-quantity')) ?? itemCount(textOf(cart.querySelector('#sc-subtotal-label-buybox')));
    subtotal = dollars(textOf(box.querySelector('#sc-subtotal-amount-buybox')));
    freeDelivery = freeDeliveryOf(box, subtotal);
  } else {
    const cart = doc.querySelector('#sc-active-cart');
    if (!cart) throw new NotTheCart(store, 'not-this-cart', `The page has no active cart, so it is not the ${store} cart`);
    lines = [...cart.querySelectorAll('[data-itemtype="active"][data-itemid]:not([data-localmarket-brand])')];
    counted = itemCount(cart.getAttribute('data-cart-total-item-count'));
  }
  // Amazon counting items the page shows no line for means the lines changed shape, not that the cart is empty.
  if (counted && !lines.length) throw new NotTheCart(store, 'not-this-cart', `Amazon counts ${counted} items in the ${store} cart, but the page has no line the reader knows`);
  const read = lines.map((line) => ({
    asin: line.getAttribute('data-asin') ?? '',
    name: (line.getAttribute('data-producttitle') ?? '').trim(),
    price: line.hasAttribute('data-price') ? Number(line.getAttribute('data-price')) : dollars(textOf(line.querySelector('.sc-product-price'))),
    quantity: Number(line.getAttribute('data-quantity') ?? 1),
    lineId: line.getAttribute('data-itemid') ?? '',
  }));
  return {
    store,
    lines: read,
    items: counted ?? read.reduce((sum, line) => sum + line.quantity, 0),
    url: `https://www.amazon.com${cartPath(store)}`,
    subtotal,
    freeDelivery,
  };
}

// Adding to a cart: a product page's HTML goes in and the one request Amazon's own add button makes for one of that
// product comes out, for the person's own browser to send. A grocery store's page (Amazon Fresh, Whole Foods Market)
// carries its button's request as data, which is posted as it is; regular Amazon's page has a form, of which only the
// fields its add button needs are posted, to the address the search results' add button posts to, never the form's own
// address, which also takes Buy Now.
//
// A page that is not that product's page throws NotTheProduct. A product's page is known by its canonical link, which
// ends in the product number on every page recorded, a store's page of a product it does not sell included. A page
// signed out has the whole add form too, so its header is checked first, as readCart does.

/** The path on amazon.com of one product's page as one store sells it. */
export function productPath(asin: string, store: Store): string {
  return STORES[store].grocery ? `/dp/${asin}?almBrandId=${STORES[store].brandId}&fpw=alm` : `/dp/${asin}`;
}

/** The one POST Amazon's add button makes, with the headers it sends; the browser adds its cookies. */
export type AddRequest = { path: string; body: string; headers: Record<string, string> };

/** Why a page is not the product's page: `signed-out` when Amazon showed it to someone not signed in, `not-this-product` for anything else. */
export type NotTheProductKind = 'signed-out' | 'not-this-product';

/** Thrown by addRequest and productPrice for a page that is not the product's page. The message is the reason, fit for a log. */
export class NotTheProduct extends Error {
  override name = 'NotTheProduct';
  constructor(
    readonly asin: string,
    readonly store: Store,
    readonly kind: NotTheProductKind,
    message: string,
  ) {
    super(message);
  }
}

/** A product's page to search, once it is known to be that product's page, shown to someone signed in; throws NotTheProduct otherwise. */
function productPage(html: string, asin: string, store: Store): DocumentFragment {
  const doc = parse(html);
  if (shownSignedOut(doc))
    throw new NotTheProduct(asin, store, 'signed-out', `Amazon showed the product page to someone not signed in`);
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
  let shown: string | undefined;
  try {
    shown = canonical ? new URL(canonical, 'https://www.amazon.com').pathname.split('/').at(-1) : undefined;
  } catch {
    shown = undefined;
  }
  if (!shown) throw new NotTheProduct(asin, store, 'not-this-product', `The page names no product, so it is not the page of ${asin}`);
  if (shown !== asin) throw new NotTheProduct(asin, store, 'not-this-product', `The page is the page of ${shown}, not of ${asin}`);
  return doc;
}

/** One field of regular Amazon's add form, '' when the page has no form or the form no such field. */
const addField = (doc: DocumentFragment, name: string) => doc.querySelector('#addToCart')?.querySelector(`input[name="${name}"]`)?.getAttribute('value') ?? '';

/** Throws NotTheProduct when regular Amazon's add form adds another product than the page's own, or names none. */
function holdFormTo(doc: DocumentFragment, asin: string): void {
  const formAsin = addField(doc, 'items[0.base][asin]');
  if (formAsin !== asin) throw new NotTheProduct(asin, 'Amazon', 'not-this-product', `The page's add form adds ${formAsin || 'no product'}, not ${asin}`);
}

/** The grocery add button's request data, with the store and product it names, or null when the page has none. */
function groceryButton(doc: DocumentFragment): { payload: string; data: Record<string, unknown> } | null {
  const element = doc.querySelector('[data-action="fresh-add-to-cart"]');
  if (!element) return null;
  // A button with no request data reads as a button whose request lacks every field, which throws.
  const payload = element.getAttribute('data-fresh-add-to-cart') ?? '';
  try {
    const data: unknown = JSON.parse(payload);
    return { payload, data: typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : {} };
  } catch {
    return { payload, data: {} };
  }
}

/** The fields every recorded grocery add button carries, each a word: without one the request is not one recorded. */
const GROCERY_FIELDS = ['asin', 'brandId', 'csrfToken', 'offerListingID'] as const;

/**
 * The request that puts one of a product in one store's cart, read from that product's page at `productPath(asin,
 * store)`, or `{ notForSale }` with the reason in plain words when the store does not sell it right now. Throws
 * NotTheProduct for a page that is not the product's page, a signed-out page included, and for an add button whose
 * request is not the shape recorded, so a caller never sends a request it cannot vouch for.
 */
export function addRequest(html: string, asin: string, store: Store): AddRequest | { notForSale: string } {
  const doc = productPage(html, asin, store);
  const button = groceryButton(doc);
  const { brandId, grocery } = STORES[store];
  if (grocery) {
    if (!button) return { notForSale: `${store} does not sell it right now` };
    const missing = GROCERY_FIELDS.filter((name) => typeof button.data[name] !== 'string' || !button.data[name]);
    if (missing.length)
      throw new NotTheProduct(asin, store, 'not-this-product', `The page's add button has no ${missing.join(', ')}, so its request is not one recorded`);
    if (button.data.asin !== asin) throw new NotTheProduct(asin, store, 'not-this-product', `The page's add button adds ${String(button.data.asin)}, not ${asin}`);
    if (button.data.brandId !== brandId) {
      const other = storeOfBrand(String(button.data.brandId));
      return { notForSale: other ? `${store} does not sell it right now; ${other} does` : `${store} does not sell it right now` };
    }
    return { path: '/alm/addtofreshcart', body: button.payload, headers: { 'Content-Type': 'application/json', Accept: 'application/json' } };
  }
  const field = (name: string) => addField(doc, name);
  const offer = field('items[0.base][offerListingId]');
  // A grocery product's page on regular Amazon offers it for delivery with a form whose cartType puts it in a grocery
  // cart (recorded as LOCAL_MARKET), and for pickup with a grocery store's button: neither adds to the regular cart.
  if (field('cartType')) return { notForSale: 'Amazon sells it only through Amazon Fresh or Whole Foods Market' };
  if (!offer) {
    const other = button && typeof button.data.brandId === 'string' ? storeOfBrand(button.data.brandId) : null;
    return { notForSale: other ? `Amazon sells it only through ${other}` : 'Amazon does not sell it right now' };
  }
  const token = field('anti-csrftoken-a2z');
  if (!token) throw new NotTheProduct(asin, store, 'not-this-product', `The page's add form carries no token to add with`);
  holdFormTo(doc, asin);
  const body = new URLSearchParams({
    'anti-csrftoken-a2z': token,
    clientName: field('clientName'),
    'items[0.base][asin]': asin,
    'items[0.base][offerListingId]': offer,
    'items[0.base][quantity]': '1',
  }).toString();
  return { path: '/cart/add-to-cart?ref=dp_start-bbf_1_glance', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } };
}

/**
 * What regular Amazon asks for one of a product today, in cents, read from the product's page at `productPath(asin,
 * 'Amazon')`: the price of buying it once, new, never the Subscribe & Save price, a list price or a price per ounce. null
 * when the page shows no such price plainly, since a wrong price is worse than none: a product regular Amazon has no offer
 * for (unavailable, a choice of other sellers only, or sold through a grocery store), a price range, prices that
 * disagree, or a price other than the one its add form names. Throws NotTheProduct, as addRequest does, for a page that is
 * not the product's page, a signed-out page included, and for one whose add form adds another product.
 */
export function productPrice(html: string, asin: string): number | null {
  const doc = productPage(html, asin, 'Amazon');
  // With no offer in the add form there is nothing to buy from the page, and a form with a cartType fills a grocery cart.
  if (!addField(doc, 'items[0.base][offerListingId]') || addField(doc, 'cartType')) return null;
  holdFormTo(doc, asin);
  // The product's own price block, once for each way to buy it that the page offers, each naming its way: NEW for buying it
  // once and SNS for Subscribe & Save. A page that names no way, as recorded for grocery products, has its one price read.
  const shown = [...doc.querySelectorAll('#corePriceDisplay_desktop_feature_div .priceToPay')]
    .filter((price) => !price.closest('.aok-hidden'))
    .map((price) => ({ way: price.closest('[data-csa-c-buying-option-type]')?.getAttribute('data-csa-c-buying-option-type'), price }));
  const named = shown.some(({ way }) => way);
  const prices = new Set(shown.filter(({ way }) => !named || way === 'NEW').map(({ price }) => onePriceCents(price)));
  const [cents = null] = prices;
  if (prices.size !== 1 || cents === null) return null;
  const formAmount = addField(doc, 'items[0.base][customerVisiblePrice][amount]');
  return formAmount && Math.round(Number(formAmount) * 100) !== cents ? null : cents;
}

/** One product's line in the cart a grocery add answered with: how many are now in the cart, and Amazon's words for it ("2 in cart"). */
export type GroceryAddAnswer = { quantity: number; amountInCart: string };

/**
 * Amazon's answer to a grocery add, the text that came back from posting `addRequest`'s request for a grocery store: the
 * product's line in the cart after it, or null when the answer does not confirm the add. It confirms one only when it
 * says the add succeeded and lists the product with a quantity, as every answer recorded does, so a sign-in page, an
 * error page, an answer about another product and a shape not recorded are all null. The button adds one at a time, so an
 * app adding several posts the next only once this confirmed the last.
 */
export function readGroceryAddAnswer(text: string, asin: string): GroceryAddAnswer | null {
  try {
    const answer = JSON.parse(text);
    // The answer lists the whole cart, so a product already in it is listed whether or not this add went in.
    if (answer?.addSuccessful !== true) return null;
    const items = answer.clientResponseModel?.items as { ASIN?: string; quantity?: unknown; amountInCart?: unknown }[] | undefined;
    const line = items?.find((item) => item.ASIN === asin);
    if (typeof line?.quantity !== 'number' || line.quantity <= 0) return null;
    return { quantity: line.quantity, amountInCart: typeof line.amountInCart === 'string' ? line.amountInCart : '' };
  } catch {
    return null;
  }
}
