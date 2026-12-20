// Reading Amazon's store search. The pages here keep the structure of real recordings, with every product, price, number
// and name made up (test/fixtures/amazon-search/README.md says what each is and what is not yet known).
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { Store } from '../server/amazon-orders';
import { NotTheSearch, readSearch, searchPath } from '../server/amazon-search';

const FIXTURES = join(import.meta.dir, 'fixtures/amazon-search');
const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');
const cartFixture = (name: string) => readFileSync(join(import.meta.dir, 'fixtures/amazon-cart', name), 'utf8');
const STORES: Store[] = ['Amazon Fresh', 'Whole Foods Market', 'Amazon'];

/** What readSearch threw, as kind and message, or a failure when it threw nothing. */
function refusal(html: string, store: Store): { kind: string; message: string } {
  try {
    readSearch(html, store);
  } catch (error) {
    if (!(error instanceof NotTheSearch)) throw error;
    expect(error.store).toBe(store);
    expect(error.name).toBe('NotTheSearch');
    return { kind: error.kind, message: error.message };
  }
  throw new Error(`readSearch read the page as a search of ${store}`);
}

test('a search result reads as product number, name, price, unit price, past purchase, ad and whether it can be added', () => {
  expect(readSearch(fixture('search-fresh.html'), 'Amazon Fresh')).toEqual([
    { asin: 'B0TEST0001', name: 'Example Greek Yogurt 32oz', price: 5.97, unitPrice: '$5.97 / count', purchased: 'Sep 2026', sponsored: true, canAdd: true },
    { asin: 'B0TEST0002', name: 'Example Low-Fat Yogurt 16oz', price: 3.49, unitPrice: '$0.22 / ounce', purchased: null, sponsored: false, canAdd: false },
  ]);
});

test('a Whole Foods result is named by its brand and the rest of its name, joined as Amazon joins them', () => {
  expect(readSearch(fixture('search-wholefoods.html'), 'Whole Foods Market').map(({ asin, name, sponsored, canAdd }) => ({ asin, name, sponsored, canAdd }))).toEqual([
    // The brand heading sits above the product link's heading; the picture shows a comma between them.
    { asin: 'B0TEST0101', name: 'Example Market, Organic Crushed Tomatoes, 28 Ounce', sponsored: false, canAdd: true },
    // A space between them, in a picture description that is marked as an ad and cut short.
    {
      asin: 'B0TEST0102',
      name: 'Sample Farms Organic Tomato Puree, 24 oz - Vine Ripened Plum Tomatoes, Packed in Glass Jars for Sauces and Soups',
      sponsored: true,
      canAdd: false,
    },
    // No brand heading: the link's heading already holds the whole name.
    { asin: 'B0TEST0103', name: 'Tidy Pantry, Organic Whole Peeled Tomatoes, 28 oz.', sponsored: false, canAdd: false },
    // No picture to show the join: a comma.
    { asin: 'B0TEST0104', name: 'Plain Grove, Diced Tomatoes, 15 Ounce', sponsored: false, canAdd: false },
  ]);
});

test("Amazon's own no results page is an empty list", () => {
  expect(readSearch(fixture('no-results-fresh.html'), 'Amazon Fresh')).toEqual([]);
  expect(readSearch(fixture('no-results-wholefoods.html'), 'Whole Foods Market')).toEqual([]);
});

test('a signed-out page throws as signed out, even with results on it, never reading as results or as none', () => {
  for (const store of STORES) {
    const signedOut = { kind: 'signed-out', message: `Amazon showed the ${store} search to someone not signed in` };
    for (const name of ['signed-out-cart.html', 'signed-out-grocery.html', 'product-signed-out.html']) expect(refusal(cartFixture(name), store)).toEqual(signedOut);
    // No signed-out search has been recorded (README): a results page under the header every signed-out page has.
    for (const name of ['search-fresh.html', 'no-results-fresh.html']) expect(refusal(fixture(name).replace('Hello, Example', 'Hello, sign in'), store)).toEqual(signedOut);
  }
});

test('a page refusing the request and a page of nothing throw instead of reading as no results', () => {
  for (const store of STORES) {
    for (const page of [fixture('refused.html'), cartFixture('refused.html'), '']) {
      expect(refusal(page, store)).toEqual({ kind: 'not-this-search', message: `The page names no store searched, so it is not a search of ${store}` });
    }
  }
});

test("one store's search is never read as another store's, its no results page included", () => {
  expect(refusal(fixture('search-fresh.html'), 'Whole Foods Market')).toEqual({ kind: 'not-this-search', message: 'The page is a search of Amazon Fresh, not of Whole Foods Market' });
  expect(refusal(fixture('no-results-wholefoods.html'), 'Amazon Fresh')).toEqual({ kind: 'not-this-search', message: 'The page is a search of Whole Foods Market, not of Amazon Fresh' });
  expect(refusal(fixture('search-fresh.html'), 'Amazon')).toEqual({ kind: 'not-this-search', message: 'The page is a search of Amazon Fresh, not of Amazon' });
  // All of Amazon's departments together, or one that is not a grocery store's, is regular Amazon.
  for (const department of ['aps', 'garden']) {
    const regular = fixture('search-fresh.html').replace('selected="selected" value="search-alias=amazonfresh"', `selected="selected" value="search-alias=${department}"`);
    expect(readSearch(regular, 'Amazon')).toHaveLength(2);
    expect(refusal(regular, 'Amazon Fresh').message).toBe('The page is a search of Amazon, not of Amazon Fresh');
  }
});

test("a search whose results changed shape, or with neither results nor Amazon's message, throws instead of reading as none", () => {
  const unknown = { kind: 'not-this-search', message: 'The Amazon Fresh search shows no result the reader knows and does not say there are none' };
  expect(refusal(fixture('search-fresh.html').replaceAll('"s-search-result"', '"s-changed-result"'), 'Amazon Fresh')).toEqual(unknown);
  expect(refusal(fixture('search-fresh.html').replaceAll(/<(\/?)h2/g, '<$1h3'), 'Amazon Fresh')).toEqual(unknown);
  expect(refusal(fixture('no-results-fresh.html').replaceAll('messaging-messages-no-results-aps-fallback', 'changed'), 'Amazon Fresh')).toEqual(unknown);
});

test('a result whose name cannot be read is left out, and the others are read', () => {
  const page = fixture('search-fresh.html').replace(/<h2 aria-label="Example Greek[\s\S]*?<\/h2>/, '');
  expect(readSearch(page, 'Amazon Fresh').map((result) => result.asin)).toEqual(['B0TEST0002']);
});

test('a unit price for a number of units keeps the number', () => {
  const page = fixture('search-fresh.html').replace('($0.22$0.22/ounce)', '($0.28$0.28/100 Sheets)');
  expect(readSearch(page, 'Amazon Fresh')[1]!.unitPrice).toBe('$0.28 / 100 Sheets');
});

test('each store is searched in its own department', () => {
  expect(searchPath('Amazon Fresh', 'greek yogurt')).toBe('/s?k=greek+yogurt&i=amazonfresh');
  expect(searchPath('Whole Foods Market', 'mac & cheese')).toBe('/s?k=mac+%26+cheese&i=wholefoods');
  expect(searchPath('Amazon', 'trash bags')).toBe('/s?k=trash+bags');
});

test('the part has its own import name', async () => {
  const byName = await import('app-kit/amazon-search');
  expect(byName.readSearch).toBe(readSearch);
  expect(byName.searchPath).toBe(searchPath);
  expect(byName.NotTheSearch).toBe(NotTheSearch);
});

test('every fixture holds only made-up product numbers, offers, names and people', () => {
  const pages = readdirSync(FIXTURES).filter((name) => name.endsWith('.html'));
  expect(pages).toHaveLength(5);
  for (const name of pages) {
    const text = fixture(name);
    for (const [, product] of text.matchAll(/(?:data-asin="|\/dp\/|\[asin\]" value=")([A-Z0-9]{10})\b/g)) expect(product).toStartWith('B0TEST');
    for (const [, offer] of text.matchAll(/\[offerListingId\]" value="([^"]+)"/g)) expect(offer).toMatch(/^OFFER-\d{4}$/);
    for (const [, title] of text.matchAll(/s-image" alt="(?:Sponsored Ad - )?([^"]+)"/g)) expect(title).toMatch(/^(Example|Sample|Tidy|Plain) /);
    for (const [, hello] of text.matchAll(/>Hello, ([^<]+)</g)) expect(hello).toBe('Example');
  }
});
