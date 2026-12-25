// The request that adds a product to an Amazon cart, read from its product page. The pages here keep the structure of
// real recordings, with every product, token and name made up (test/fixtures/amazon-cart/README.md says what each is).
import { expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { addRequest, NotTheProduct, productPath, productPrice, readGroceryAddAnswer } from '../server/amazon-cart';
import type { Store } from '../server/amazon-orders';
import { refusal as neverSent } from '../extension/worker/amazon-never-sent.js';

const fixture = (name: string) => readFileSync(join(import.meta.dir, 'fixtures/amazon-cart', name), 'utf8');
const STORES: Store[] = ['Amazon Fresh', 'Whole Foods Market', 'Amazon'];

/** What a reader of a product's page, addRequest unless another is given, threw, as kind and message, or a failure when it threw nothing. */
function thrown(html: string, asin: string, store: Store, read: (html: string, asin: string, store: Store) => unknown = addRequest): { kind: string; message: string } {
  try {
    read(html, asin, store);
  } catch (error) {
    if (!(error instanceof NotTheProduct)) throw error;
    expect(error).toMatchObject({ name: 'NotTheProduct', asin, store });
    return { kind: error.kind, message: error.message };
  }
  throw new Error(`The page was read as the page of ${asin} at ${store}`);
}

test("a grocery store's add is its button's own data, posted as JSON to the grocery cart", () => {
  const request = addRequest(fixture('product-fresh.html'), 'B0TEST0001', 'Amazon Fresh');
  expect(request).toEqual({
    path: '/alm/addtofreshcart',
    body: expect.any(String),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  });
  if (!('body' in request)) throw new Error('no request');
  expect(JSON.parse(request.body)).toMatchObject({ asin: 'B0TEST0001', brandId: 'QW1hem9uIEZyZXNo', csrfToken: 'TOKEN-PRODUCT', offerListingID: 'OFFER-0001' });
});

test("regular Amazon's add posts only the add button's fields, for one, never to the form's address that takes Buy Now", () => {
  const request = addRequest(fixture('product-regular.html'), 'B0TEST0003', 'Amazon');
  expect(request).toEqual({
    path: '/cart/add-to-cart?ref=dp_start-bbf_1_glance',
    body: 'anti-csrftoken-a2z=TOKEN-PRODUCT&clientName=OffersX_OfferDisplay_DetailPage&items%5B0.base%5D%5Basin%5D=B0TEST0003&items%5B0.base%5D%5BofferListingId%5D=OFFER-0003&items%5B0.base%5D%5Bquantity%5D=1',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
});

test('every add request passes the never-sent list', () => {
  for (const [page, asin, store] of [
    ['product-fresh.html', 'B0TEST0001', 'Amazon Fresh'],
    ['product-grocery-on-regular.html', 'B0TEST0001', 'Whole Foods Market'],
    ['product-regular.html', 'B0TEST0003', 'Amazon'],
  ] as const) {
    const request = addRequest(fixture(page), asin, store);
    if (!('body' in request)) throw new Error(`${page} gave no request`);
    expect(neverSent('POST', request.path, request.body)).toBeNull();
  }
});

test('a product the store does not sell right now is not for sale, in plain words', () => {
  expect(addRequest(fixture('product-not-sold.html'), 'B0TEST0003', 'Whole Foods Market')).toEqual({ notForSale: 'Whole Foods Market does not sell it right now' });
  expect(addRequest(fixture('product-not-sold.html'), 'B0TEST0003', 'Amazon')).toEqual({ notForSale: 'Amazon does not sell it right now' });
  expect(addRequest(fixture('product-regular.html'), 'B0TEST0003', 'Amazon Fresh')).toEqual({ notForSale: 'Amazon Fresh does not sell it right now' });
});

test("a grocery product's regular page carries another store's button, which is never posted for the store asked", () => {
  // Recorded 2026-11-05: an Amazon Fresh product's page on regular Amazon offered it for delivery with a form for a
  // grocery cart and for pickup with Whole Foods Market's button.
  const page = fixture('product-grocery-on-regular.html');
  expect(addRequest(page, 'B0TEST0001', 'Amazon')).toEqual({ notForSale: 'Amazon sells it only through Amazon Fresh or Whole Foods Market' });
  // A grocery button with no regular offer beside it.
  const onlyButton = fixture('product-fresh.html');
  expect(addRequest(onlyButton, 'B0TEST0001', 'Amazon')).toEqual({ notForSale: 'Amazon sells it only through Amazon Fresh' });
  expect(addRequest(page, 'B0TEST0001', 'Amazon Fresh')).toEqual({ notForSale: 'Amazon Fresh does not sell it right now; Whole Foods Market does' });
  expect(addRequest(page, 'B0TEST0001', 'Whole Foods Market')).toMatchObject({ path: '/alm/addtofreshcart' });
});

test("a page that is not the product's page throws, whatever it holds", () => {
  for (const store of STORES) {
    expect(thrown(fixture('product-regular.html'), 'B0TEST0001', store)).toEqual({ kind: 'not-this-product', message: 'The page is the page of B0TEST0003, not of B0TEST0001' });
    expect(thrown(fixture('refused.html'), 'B0TEST0001', store)).toEqual({ kind: 'not-this-product', message: 'The page names no product, so it is not the page of B0TEST0001' });
    expect(thrown(fixture('cart-fresh.html'), 'B0TEST0001', store).kind).toBe('not-this-product');
    expect(thrown('', 'B0TEST0001', store).kind).toBe('not-this-product');
  }
});

test('a signed-out page throws as signed out, though it has the whole add form', () => {
  for (const store of STORES) {
    expect(thrown(fixture('product-signed-out.html'), 'B0TEST0003', store)).toEqual({ kind: 'signed-out', message: 'Amazon showed the product page to someone not signed in' });
  }
});

test('an add button or form that names another product, or carries no token, throws rather than adding', () => {
  const otherButton = fixture('product-fresh.html').replace('&quot;asin&quot;:&quot;B0TEST0001', '&quot;asin&quot;:&quot;B0TEST0002');
  expect(thrown(otherButton, 'B0TEST0001', 'Amazon Fresh').message).toBe("The page's add button adds B0TEST0002, not B0TEST0001");
  const brokenButton = fixture('product-fresh.html').replace(/data-fresh-add-to-cart="[^"]*"/, 'data-fresh-add-to-cart="not data"');
  expect(thrown(brokenButton, 'B0TEST0001', 'Amazon Fresh').message).toBe("The page's add button has no asin, brandId, csrfToken, offerListingID, so its request is not one recorded");
  const noData = fixture('product-fresh.html').replace(/data-fresh-add-to-cart="[^"]*"/, '');
  expect(thrown(noData, 'B0TEST0001', 'Amazon Fresh').message).toBe("The page's add button has no asin, brandId, csrfToken, offerListingID, so its request is not one recorded");
  const noOffer = fixture('product-fresh.html').replace('&quot;offerListingID&quot;:&quot;OFFER-0001&quot;', '&quot;offerListingID&quot;:&quot;&quot;');
  expect(thrown(noOffer, 'B0TEST0001', 'Amazon Fresh').message).toBe("The page's add button has no offerListingID, so its request is not one recorded");
  const noToken = fixture('product-fresh.html').replace('&quot;csrfToken&quot;:&quot;TOKEN-PRODUCT&quot;,', '');
  expect(thrown(noToken, 'B0TEST0001', 'Amazon Fresh').message).toBe("The page's add button has no csrfToken, so its request is not one recorded");
  const otherForm = fixture('product-regular.html').replace('name="items[0.base][asin]" value="B0TEST0003"', 'name="items[0.base][asin]" value="B0TEST0004"');
  expect(thrown(otherForm, 'B0TEST0003', 'Amazon').message).toBe("The page's add form adds B0TEST0004, not B0TEST0003");
  const noFormToken = fixture('product-regular.html').replace('name="anti-csrftoken-a2z" value="TOKEN-PRODUCT"', 'name="anti-csrftoken-a2z" value=""');
  expect(thrown(noFormToken, 'B0TEST0003', 'Amazon').message).toBe("The page's add form carries no token to add with");
});

test("a product's price is what buying it once costs, not its Subscribe & Save, list or per-count price, nor another product's", () => {
  expect(productPrice(fixture('product-regular.html'), 'B0TEST0003')).toBe(952);
  // The Subscribe & Save block first on the page.
  const page = fixture('product-regular.html');
  const [once, subscribe] = [page.indexOf('<div id="apex_desktop_newAccordionRow">'), page.indexOf('<div id="apex_desktop_snsAccordionRowMiddle">')];
  const end = page.indexOf('</div>\n<div id="similarities_feature_div">');
  expect(productPrice(page.slice(0, once) + page.slice(subscribe, end) + page.slice(once, subscribe) + page.slice(end), 'B0TEST0003')).toBe(952);
  // A page with one way to buy that names none, its price written for a screen reader too, as a grocery product's is.
  const unnamed = page.slice(0, once) + '<div id="corePriceDisplay_desktop_feature_div"><span class="a-price priceToPay"><span class="a-offscreen">$1,009.52</span><span aria-hidden="true">$1,009.52</span></span></div>' + page.slice(end);
  expect(productPrice(unnamed.replace('[amount]" value="9.52"', '[amount]" value="1009.52"'), 'B0TEST0003')).toBe(100952);
});

test('a product with no price of its own that can be read plainly has none', () => {
  const page = fixture('product-regular.html');
  const price = (from: string | RegExp, to: string) => {
    const changed = page.replace(from, to);
    expect(changed).not.toBe(page);
    return productPrice(changed, 'B0TEST0003');
  };
  // Not sold here, and sold only through a grocery store, whose price the page shows.
  expect(productPrice(fixture('product-not-sold.html'), 'B0TEST0003')).toBeNull();
  expect(productPrice(fixture('product-grocery-on-regular.html'), 'B0TEST0001')).toBeNull();
  // No offer to buy, as with a choice of other sellers only.
  expect(price('value="OFFER-0003"', 'value=""')).toBeNull();
  // Only Subscribe & Save, only used, or a hidden price.
  expect(price('data-csa-c-buying-option-type="NEW"', 'data-csa-c-buying-option-type="USED"')).toBeNull();
  expect(price('<div id="apex_desktop_newAccordionRow">', '<div id="apex_desktop_newAccordionRow" class="aok-hidden">')).toBeNull();
  // No block of its own, though the block of another product and the list price are still there.
  expect(price(/ priceToPay /, ' ')).toBeNull();
  expect(price(/corePriceDisplay_desktop_feature_div/g, 'another_div')).toBeNull();
  // A range, a price with no cents beside it, and a price that is not the one its add form names.
  expect(price('<span class="a-price-fraction">52</span>', '<span class="a-price-fraction">52</span> - $14.99')).toBeNull();
  expect(price('<span class="a-price-fraction">52</span>', '')).toBeNull();
  expect(price('<span class="a-price-fraction">52</span>', '<span class="a-price-fraction">25</span>')).toBeNull();
  expect(price('[amount]" value="9.52"', '[amount]" value="9.25"')).toBeNull();
  // Two blocks for buying it once that disagree.
  expect(price('data-csa-c-buying-option-type="SNS"', 'data-csa-c-buying-option-type="NEW"')).toBeNull();
});

test("a price is never read from a page that is not the product's, for the same reasons as an add", () => {
  for (const [name, asin] of [['product-signed-out.html', 'B0TEST0003'], ['product-regular.html', 'B0TEST0001'], ['refused.html', 'B0TEST0001']] as const)
    expect(thrown(fixture(name), asin, 'Amazon', productPrice)).toEqual(thrown(fixture(name), asin, 'Amazon'));
  expect(thrown(fixture('product-signed-out.html'), 'B0TEST0003', 'Amazon', productPrice).kind).toBe('signed-out');
  expect(thrown('', 'B0TEST0003', 'Amazon', productPrice).kind).toBe('not-this-product');
  // The page is the product's, and its price block and add form agree, but the form adds another product.
  const otherForm = fixture('product-regular.html').replace('name="items[0.base][asin]" value="B0TEST0003"', 'name="items[0.base][asin]" value="B0TEST0004"');
  expect(thrown(otherForm, 'B0TEST0003', 'Amazon', productPrice)).toEqual({ kind: 'not-this-product', message: "The page's add form adds B0TEST0004, not B0TEST0003" });
});

test("each store's product page has its own address", () => {
  expect(productPath('B0TEST0001', 'Amazon Fresh')).toBe('/dp/B0TEST0001?almBrandId=QW1hem9uIEZyZXNo&fpw=alm');
  expect(productPath('B0TEST0001', 'Whole Foods Market')).toBe('/dp/B0TEST0001?almBrandId=VUZHIFdob2xlIEZvb2Rz&fpw=alm');
  expect(productPath('B0TEST0003', 'Amazon')).toBe('/dp/B0TEST0003');
});

test("a grocery add's answer gives the product's line in the cart after it", () => {
  expect(readGroceryAddAnswer(fixture('fresh-add-answer.json'), 'B0TEST0001')).toEqual({ quantity: 1, amountInCart: '1 in cart' });
  expect(readGroceryAddAnswer(fixture('fresh-add-answer.json'), 'B0TEST0007')).toEqual({ quantity: 2, amountInCart: '2 in cart' });
});

test('an answer that does not confirm the add of the product is null', () => {
  const answer = fixture('fresh-add-answer.json');
  expect(readGroceryAddAnswer(answer, 'B0TEST0099')).toBeNull();
  // The answer lists the whole cart, so a product already in it is listed though the add failed or is not said to have gone in.
  expect(readGroceryAddAnswer(answer.replace('"addSuccessful":true', '"addSuccessful":false'), 'B0TEST0001')).toBeNull();
  expect(readGroceryAddAnswer(answer.replace(',"addSuccessful":true', ''), 'B0TEST0001')).toBeNull();
  expect(readGroceryAddAnswer(answer.replace('"quantity":1', '"quantity":0'), 'B0TEST0001')).toBeNull();
  expect(readGroceryAddAnswer(answer.replace('"quantity":1,', ''), 'B0TEST0001')).toBeNull();
  // A sign-in page, a refused request, and answers that are not the shape recorded.
  for (const text of [fixture('signed-out-cart.html'), fixture('refused.html'), '', 'null', '[]', '{"addSuccessful":true}', '{"addSuccessful":true,"clientResponseModel":{"items":{}}}'])
    expect(readGroceryAddAnswer(text, 'B0TEST0001')).toBeNull();
});

test('the add is part of the cart import name', async () => {
  const byName = await import('app-kit/amazon-cart');
  expect(byName.addRequest).toBe(addRequest);
  expect(byName.productPath).toBe(productPath);
  expect(byName.productPrice).toBe(productPrice);
  expect(byName.NotTheProduct).toBe(NotTheProduct);
  expect(byName.readGroceryAddAnswer).toBe(readGroceryAddAnswer);
});

test('the README says what the add request and the never-sent list each do', () => {
  const readme = readFileSync(join(import.meta.dir, '..', 'README.md'), 'utf8');
  for (const row of ['| `productPath(asin, store)` |', '| `addRequest(html, asin, store)` |', '| `productPrice(html, asin)` |', '| `NotTheProduct` |', '| `readGroceryAddAnswer(text, asin)` |', '| `refusal(method, path, body)` |', '| `landedOutside(url)` |'])
    expect(readme).toContain(row);
  expect(readme).toContain('`extension/worker/amazon-never-sent.js`');
});
