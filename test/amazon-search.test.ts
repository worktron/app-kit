// Reading Amazon's store search. The pages here keep the structure of real recordings, with every product, price, number
// and name made up (test/fixtures/amazon-search/README.md says what each is and what is not yet known).
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { Store } from '../server/amazon-orders';
import { NotTheSearch, readSearch, searchPath } from '../server/amazon-search';
import { isPictureId, pictureUrl } from '../server/amazon-search/picture';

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

test('a search result reads as product number, name, price, unit price, past purchase, ad, whether it can be added, picture and rating', () => {
  expect(readSearch(fixture('search-fresh.html'), 'Amazon Fresh')).toEqual([
    { asin: 'B0TEST0001', name: 'Example Greek Yogurt 32oz', price: 5.97, unitPrice: '$5.97 / count', purchased: 'Sep 2026', sponsored: true, canAdd: true, picture: '71EXAMPLE1L', rating: { stars: 4.7, count: 16887 } },
    { asin: 'B0TEST0002', name: 'Example Low-Fat Yogurt 16oz', price: 3.49, unitPrice: '$0.22 / ounce', purchased: null, sponsored: false, canAdd: false, picture: '81EXAMP+E2L', rating: { stars: 5, count: 1 } },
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

test('a Whole Foods result reads with its picture and rating, and as null where it shows none', () => {
  expect(readSearch(fixture('search-wholefoods.html'), 'Whole Foods Market').map(({ asin, picture, rating }) => ({ asin, picture, rating }))).toEqual([
    { asin: 'B0TEST0101', picture: '61EXAMPLE-L', rating: { stars: 4.6, count: 96 } },
    { asin: 'B0TEST0102', picture: '41EXAMPLE_L', rating: { stars: 3.9, count: 1204 } },
    { asin: 'B0TEST0103', picture: '51EXAMPLE3L', rating: { stars: 4, count: 310 } },
    { asin: 'B0TEST0104', picture: null, rating: null },
  ]);
});

/** The plain Fresh result, with one part of the page changed. */
function plainResult(from: string, to: string) {
  const page = fixture('search-fresh.html');
  expect(page.split(from)).toHaveLength(2);
  return readSearch(page.replace(from, () => to), 'Amazon Fresh')[1]!;
}

test('a picture is read only from an https address on the picture server that ends in its id', () => {
  const address = 'https://m.media-amazon.com/images/I/81EXAMP+E2L._AC_UL320_.jpg';
  expect(plainResult(address, 'https://m.media-amazon.com/images/I/81EXAMP+E2L.jpg').picture).toBe('81EXAMP+E2L');
  for (const other of [
    'http://m.media-amazon.com/images/I/81EXAMP+E2L._AC_UL320_.jpg',
    'https://example.com/images/I/81EXAMP+E2L._AC_UL320_.jpg',
    'https://m.media-amazon.com.example.com/images/I/81EXAMP+E2L._AC_UL320_.jpg',
    'https://m.media-amazon.com@example.com/images/I/81EXAMP+E2L._AC_UL320_.jpg',
    'https://m.media-amazon.com:8443/images/I/81EXAMP+E2L._AC_UL320_.jpg',
    '//m.media-amazon.com/images/I/81EXAMP+E2L._AC_UL320_.jpg',
    '/images/I/81EXAMP+E2L._AC_UL320_.jpg',
    'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    '',
    'https://m.media-amazon.com/images/G/01/81EXAMP+E2L._AC_UL320_.jpg',
    'https://m.media-amazon.com/images/I/81EXAMP+E2L',
    'https://m.media-amazon.com/images/I/._AC_UL320_.jpg',
    'https://m.media-amazon.com/images/I/81EXAMP+E2L._AC_UL320_.jpg/more',
    'https://m.media-amazon.com/images/I/81EXAMPLE%2F..%2F2L._AC_UL320_.jpg',
    'https://m.media-amazon.com/images/I/81EXAMPLE&quot;2L._AC_UL320_.jpg',
    'https://m.media-amazon.com/other?/images/I/81EXAMP+E2L._AC_UL320_.jpg',
  ])
    expect({ other, picture: plainResult(address, other).picture }).toEqual({ other, picture: null });
});

test("a badge's logo is never read as the product's picture", () => {
  const page = fixture('search-fresh.html').replace(/<div class="s-product-image-container[\s\S]*?<\/span><\/div>/, '');
  expect(page).toContain('01EXAMPLE-L');
  expect(readSearch(page, 'Amazon Fresh').map((result) => result.picture)).toEqual([null, '81EXAMP+E2L']);
});

test('a rating is null unless both its stars and its count are read', () => {
  const stars = '<span class="a-icon-alt">5.0 out of 5 stars</span>';
  const count = 'aria-label="1 rating"';
  for (const other of ['', '<span class="a-icon-alt"></span>', '<span class="a-icon-alt">5.1 out of 5 stars</span>', '<span class="a-icon-alt">9 out of 10 stars</span>'])
    expect({ other, rating: plainResult(stars, other).rating }).toEqual({ other, rating: null });
  for (const other of ['', 'aria-label="ratings"', 'aria-label="1.5 ratings"', 'aria-label="1,2 ratings"', 'aria-label="1K ratings"', 'aria-label="-1 ratings"'])
    expect({ other, rating: plainResult(count, other).rating }).toEqual({ other, rating: null });
  expect(plainResult(count, 'aria-label="1,234,567 ratings"').rating).toEqual({ stars: 5, count: 1234567 });
});

test("a picture's address is made from its id and a size, and from nothing else", () => {
  expect(pictureUrl('81EXAMP+E2L', 480)).toBe('https://m.media-amazon.com/images/I/81EXAMP+E2L._AC_UL480_.jpg');
  for (const id of ['', '81EXAMPLE2L.', '../81EXAMPLE2L', 'a/b', 'a%2Fb', 'a b', 'a"b', 'a?b', 'a#b', '81EXAMPLE2L\n', 'https://example.com/a.jpg']) {
    expect(isPictureId(id)).toBe(false);
    expect(() => pictureUrl(id, 480)).toThrow('Not the id of an Amazon picture');
  }
  for (const size of [0, -1, 1.5, NaN, Infinity]) expect(() => pictureUrl('81EXAMPLE2L', size)).toThrow('Not a picture size');
});

test("a page's browser bundle can hold the picture's address without happy-dom", async () => {
  const byName = await import('app-kit/amazon-search/picture');
  expect(byName.pictureUrl).toBe(pictureUrl);
  const source = readFileSync(join(import.meta.dir, '../server/amazon-search/picture.ts'), 'utf8');
  expect(new Bun.Transpiler({ loader: 'ts' }).scanImports(source)).toEqual([]);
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
    for (const [, picture] of text.matchAll(/\/I\/([^/.]+)\./g)) expect(picture).toMatch(/^\d\dEXAMP[L+]E/);
    for (const [, hello] of text.matchAll(/>Hello, ([^<]+)</g)) expect(hello).toBe('Example');
  }
});
