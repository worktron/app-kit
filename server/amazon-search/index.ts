// Reading Amazon's store search: the search page's HTML goes in and its results come out. Nothing here fetches; whoever
// holds the page, such as a person's own browser, hands it over as text.
//
// A page that is not a search of that store throws NotTheSearch instead of reading as no results, so a caller never
// tells someone a store has nothing when Amazon refused the request or changed its page. Each is known by a mark recorded
// on real pages (test/fixtures/amazon-search/README.md says which, and what is not yet known):
// - the store searched is the department selected in the header's search box, #searchDropdownBox
// - Amazon's own "No results for your search query in Amazon Fresh" is a message whose widget is named for it
// - a page signed out can show results too, so a header that says "Hello, sign in" throws first.
import { dollars, parse, shownSignedOut, STORE_NAMES, STORES, textOf, type Store } from '../amazon-orders/index';
import { isPictureId } from './picture';

export type SearchResult = {
  asin: string;
  name: string;
  price: number | null;
  /** "$0.22 / ounce", or null when the result shows none. */
  unitPrice: string | null;
  /** The month in Amazon's own "Purchased Sep 2026" note, shown when the person bought it before, or null. */
  purchased: string | null;
  /** Whether Amazon marks it as an ad. A search that matches little can answer with ads alone. */
  sponsored: boolean;
  /** Whether the result has an add-to-cart button, which Amazon shows only when the store sells it now. */
  canAdd: boolean;
  /** The id of the product's picture, never its address: pictureUrl in app-kit/amazon-search/picture makes one. Null when the result shows none the reader knows. */
  picture: string | null;
  /** Its stars, 0 to 5, and how many ratings they come from, or null unless both were read. */
  rating: { stars: number; count: number } | null;
};

/**
 * Why a page is not the store's search: `signed-out` when Amazon showed it to someone not signed in, `not-this-search`
 * for anything else, such as another store's search, a page that refuses automated requests, or a change at Amazon.
 */
export type NotTheSearchKind = 'signed-out' | 'not-this-search';

/** Thrown by readSearch for a page that is not a search of the store. The message is the reason, fit for a log. */
export class NotTheSearch extends Error {
  override name = 'NotTheSearch';
  constructor(
    readonly store: Store,
    readonly kind: NotTheSearchKind,
    message: string,
  ) {
    super(message);
  }
}

/** The path on amazon.com of one store's search for some words. */
export function searchPath(store: Store, query: string): string {
  const alias = STORES[store].searchAlias;
  return `/s?${new URLSearchParams(alias ? { k: query, i: alias } : { k: query })}`;
}

/** The store whose department the page's search box has selected: regular Amazon for any that is not a grocery store's, null when the page names none. */
function storeSearched(doc: DocumentFragment): Store | null {
  const alias = doc.querySelector('#searchDropdownBox option[selected]')?.getAttribute('value')?.match(/^search-alias=(.+)$/)?.[1];
  if (!alias) return null;
  return STORE_NAMES.find((name) => STORES[name].searchAlias === alias) ?? 'Amazon';
}

/** A unit price as Amazon prints it, "($5.97$5.97/count)" or "($0.19 / ounce)", as "$5.97 / count"; a number of units ("/100 Sheets") is kept. */
function unitPrice(text: string): string | null {
  const match = text.match(/\(\s*(\$[\d.,]+)\s*(?:\$[\d.,]+)?\s*\/\s*((?:\d+ )?[A-Za-z][A-Za-z ]*)\)/);
  return match ? `${match[1]} / ${match[2]!.trim()}` : null;
}

/**
 * A result's name. Fresh and regular results hold the whole name in one heading. Since November 2026 a Whole Foods
 * result shows its brand in a heading of its own above the product link's heading, which holds the rest
 * ("365 by Whole Foods Market" over "Organic Diced Tomatoes, 14.5 Ounce"), so the two are joined. Product pages join
 * some brands with a comma and some with a space; the result's picture description is the full name, though cut
 * short on long names, so the join is taken from it, and a comma when it does not show one.
 */
function resultName(item: Element): string {
  const linked = item.querySelector('a h2');
  const title = textOf(linked ?? item.querySelector('h2'));
  const brandHeading = linked && [...item.querySelectorAll('h2')].find((heading) => !heading.closest('a'));
  const brand = brandHeading ? textOf(brandHeading) : '';
  if (!brand || !title || title.startsWith(brand)) return title || brand;
  const picture = (item.querySelector('img.s-image')?.getAttribute('alt') ?? '').replace(/^Sponsored Ad - /, '');
  const join = picture.startsWith(brand) ? picture.slice(brand.length).match(/^([,\s-]{1,3})(.*)$/) : null;
  return join && title.startsWith(join[2]!.slice(0, 12)) ? brand + join[1] + title : `${brand}, ${title}`;
}

/**
 * The id of a result's picture, from an address on Amazon's picture server alone. A result can hold a second picture of
 * the same class, a badge's logo, so only the one in the product's own picture box is read.
 */
function pictureOf(item: Element): string | null {
  const src = item.querySelector('[data-cy="image-container"] img.s-image')?.getAttribute('src') ?? '';
  if (!URL.canParse(src)) return null;
  const { protocol, host, pathname } = new URL(src);
  if (protocol !== 'https:' || host !== 'm.media-amazon.com') return null;
  // Some addresses hold more before this ("/images/W/<a name>/images/I/<id>."), and give the same picture without it.
  const id = pathname.match(/\/images\/I\/([^/.]+)\.[^/]+$/)?.[1];
  return id && isPictureId(id) ? id : null;
}

/** A result's stars ("4.7 out of 5 stars") and its number of ratings ("16,887 ratings"), or null unless both are there. */
function ratingOf(item: Element): SearchResult['rating'] {
  const stars = textOf(item.querySelector('[data-cy="reviews-ratings-slot"] .a-icon-alt')).match(/^(\d(?:\.\d+)?) out of 5 stars$/)?.[1];
  const count = [...item.querySelectorAll('a[aria-label]')]
    .map((link) => link.getAttribute('aria-label')!.trim().match(/^(\d{1,3}(?:,\d{3})+|\d+) ratings?$/)?.[1])
    .find((number) => number !== undefined);
  if (stars === undefined || count === undefined || Number(stars) > 5) return null;
  return { stars: Number(stars), count: Number(count.replaceAll(',', '')) };
}

/**
 * The results of one store's search, in Amazon's order, ads included and marked. A result whose name the reader cannot
 * find is left out, since nobody could be offered it. An empty list is Amazon's own "No
 * results" page and nothing else: every page that is not a search of this store, or whose results the reader does not
 * know, throws NotTheSearch.
 */
export function readSearch(html: string, store: Store): SearchResult[] {
  const doc = parse(html);
  if (shownSignedOut(doc)) throw new NotTheSearch(store, 'signed-out', `Amazon showed the ${store} search to someone not signed in`);
  const searched = storeSearched(doc);
  if (!searched) throw new NotTheSearch(store, 'not-this-search', `The page names no store searched, so it is not a search of ${store}`);
  if (searched !== store) throw new NotTheSearch(store, 'not-this-search', `The page is a search of ${searched}, not of ${store}`);
  if (doc.querySelector('[class*="widgetId=messaging-messages-no-results"]')) return [];
  const results = [...doc.querySelectorAll('[data-component-type="s-search-result"][data-asin]')]
    .filter((item) => /^[A-Z0-9]{10}$/.test(item.getAttribute('data-asin') ?? ''))
    .map((item) => {
      const text = textOf(item);
      return {
        asin: item.getAttribute('data-asin')!,
        name: resultName(item),
        price: dollars(textOf(item.querySelector('.a-price:not(.a-text-price) .a-offscreen'))),
        unitPrice: unitPrice(text),
        purchased: text.match(/Purchased ([A-Z][a-z]{2} \d{4})/)?.[1] ?? null,
        // Amazon runs its labels together ("Purchased Sep 2026Sponsored"), so no word boundary.
        sponsored: /Sponsored/.test(text),
        canAdd: !!item.querySelector('input[name="items[0.base][offerListingId]"]'),
        picture: pictureOf(item),
        rating: ratingOf(item),
      };
    })
    .filter((result) => result.name);
  if (!results.length)
    throw new NotTheSearch(store, 'not-this-search', `The ${store} search shows no result the reader knows and does not say there are none`);
  return results;
}
