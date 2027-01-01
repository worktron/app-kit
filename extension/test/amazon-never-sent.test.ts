// The Amazon requests no extension ever sends. The cases are amazon-connector's, whose list this is.
import { describe, expect, test } from 'bun:test'
import { landedOutside, NEVER_SENT, plainText, refusal } from '../worker/amazon-never-sent.js'

// Amazon writes a product's name in its page's address, before /dp/ and the product's id.
const NAMED_PRODUCTS = [
  '/Example-Slim-Leather-Wallet/dp/B000000001',
  '/Example-Address-Book-Large-Print/dp/B000000001',
  '/Example-Payment-Ledger/dp/B000000001/',
  '/Example-Checkout-Counter-Bell/dp/B000000001/ref=sr_1_1',
  '/Example-Proceed-With-Caution-Sign/dp/B000000001',
  '/Example-Buy-Now-Cry-Later-Notebook/dp/B000000001',
  '/Example-Place-Order-Here-Sign/dp/B000000001',
  '/Example-Caf%C3%A9-Wallet/dp/B000000001',
  '/Wallet/dp/B000000001',
]

// Each holds a word from the list somewhere other than in a product's name.
const NOT_A_NAME = [
  // Resolved or decoded, these are not a product's page.
  '/checkout/dp/B000000001/../../p/place-order',
  '/checkout/dp/B000000001/%2e%2e/%2e%2e/p/place-order',
  '/checkout/dp/B000000001/%252e%252e/%252e%252e/entry/cart',
  '/Example-Wallet/dp/B000000001/%252e%252e/%252e%252e/%252e%252e/ap/signin',
  '/wallet/dp/B000000001/%252e%252e',
  '/Example-Wallet/dp/B000000001/%252e%252e/%252e%252e/%252e%252e/gp/cart/view.html',
  '/wallet/dp/B000000001/..%2f..%2fview',
  '/a%2fcheckout/dp/B000000001',
  '/a%5ccheckout/dp/B000000001',
  '/checkout%2fentry/dp/B000000001',
  '/wallet%3f/dp/B000000001',
  '/wallet%23/dp/B000000001',
  '/wallet;a=b/dp/B000000001',
  '/w%61llet/dp/B000000001',
  '/Example-Wallet%2fdp/B000000001',
  // After the product's id, or more than one segment before /dp/.
  '/Example-Case/dp/B000000001/checkout',
  '/Example-Wallet/dp/B000000001/address',
  '/a/addresses/dp/B000000001',
  '/cpe/yourpayments/wallet/dp/B000000001',
  '/gp/buy/dp/B000000001',
  // Not a product's id.
  '/Example-Wallet/dp/',
  '/Example-Wallet/dp/B00000001',
  '/Example-Wallet/dp/B0000000011',
  '/Example-Wallet/B000000001',
  // Amazon's own pages start with these, so none is a product's name.
  '/checkout/dp/B000000001',
  '/spc/dp/B000000001',
  '/ap/dp/B000000001',
  '/ax/dp/B000000001',
  '/cpe/dp/B000000001',
  '/auto-deliveries/dp/B000000001',
]

describe('refusal', () => {
  test.each([
    ['GET', '/s?k=greek+yogurt&i=amazonfresh'],
    ['GET', '/s?k=address+book'],
    ['GET', '/dp/B000000001?almBrandId=QW1hem9uIEZyZXNo&fpw=alm'],
    ['GET', '/gp/buyagain?filterToBanner=QW1hem9uIEZyZXNo'],
    ['GET', '/your-orders/order-details?orderID=111-0000000-0000001'],
    ['GET', '/gp/your-account/order-history'],
    ['GET', '/cart/localmarket?almBrandId=QW1hem9uIEZyZXNo'],
    ['GET', '/auto-deliveries/subscriptionList'],
    ['POST', '/alm/addtofreshcart'],
    ['POST', '/cart/add-to-cart?ref=dp_start-bbf_1_glance'],
    ['POST', '/cart/localmarket/update?ref_=ox_sc_cart_update'],
    ['POST', '/cart/ref=ord_cart_shr?app-nav-type=none&dc=df'],
  ])('lets %s %s through', (method, path) => {
    expect(refusal(method, path)).toBeNull()
  })

  test.each([
    ['GET', '/checkout/entry/cart'],
    ['POST', '/checkout/p/place-order'],
    ['GET', '/gp/buy/spc/handlers/display.html'],
    ['POST', '/gp/cart/desktop/go-to-checkout.html'],
    ['GET', '/ap/signin'],
    ['GET', '/ax/claim'],
    ['GET', '/cpe/yourpayments/wallet'],
    ['GET', '/a/addresses'],
    ['GET', '/gp/css/account/address/view.html'],
    ['GET', '/dp/B000000001?redirect=/checkout'],
    ['GET', '/s?k=yogurt&ref=proceedToRetailCheckout'],
    ['POST', '/gp/product/handle-buy-box/ref=dp_start-bbf_1_glance'],
    ['POST', '/cart/byc/ref=ox_sc_byg_proceed'],
    ['GET', '/gp/cart/mobile/go-to-checkout.html/ref=ox_sc_proceed'],
    ['GET', '/gp/your-account/order-details?orderID=111-0000000-0000001'],
    ['GET', '/hz/mycd/myx'],
    // Subscriptions are read at one address; every way of changing one is refused.
    ['GET', '/auto-deliveries'],
    ['GET', '/auto-deliveries/landing'],
    ['GET', '/auto-deliveries/checkout/subscribe'],
    ['GET', '/auto-deliveries/subscriptionList/edit'],
    ['POST', '/auto-deliveries/ajax/subscription/'],
    ['GET', '/gp/subscribe-and-save/manage'],
  ])('refuses %s %s', (method, path) => {
    expect(refusal(method, path)).toBe(NEVER_SENT)
  })

  test('an encoded path or query is read as Amazon reads it', () => {
    for (const [method, path] of [
      ['POST', '/check%6fut/entry/cart'],
      ['POST', '/%63heckout/p/pl%61ce-order'],
      ['GET', '/%61p/signin'],
      ['GET', '/%2561p/signin'],
      ['GET', '/dp/%2e%2e/ap/signin'],
      ['GET', '/dp/%2E%2E/%2E%2E/cpe/yourpayments/wallet'],
      ['GET', '/s?ref=pro%2563eedToRetailCheckout'],
    ] as const) {
      expect([method, path, refusal(method, path)]).toEqual([method, path, NEVER_SENT])
    }
  })

  test("a product's page is read whatever the product is called", () => {
    for (const path of NAMED_PRODUCTS) expect([path, refusal('GET', path)]).toEqual([path, null])
  })

  test("a product's name hides nothing: only the name itself is left out, only when reading, and only as Amazon writes one", () => {
    for (const path of NOT_A_NAME) expect([path, refusal('GET', path)]).toEqual([path, NEVER_SENT])
    for (const path of NAMED_PRODUCTS) expect([path, refusal('POST', path)]).toEqual([path, NEVER_SENT])
    expect(refusal('GET', '/Example-Slim-Leather-Wallet/dp/B000000001?redirect=/checkout')).toBe(NEVER_SENT)
  })

  test('only GET and POST are sent, only to paths on www.amazon.com, and a GET carries no body', () => {
    expect(refusal('DELETE', '/gp/cart/view.html')).toBe('DELETE is never sent')
    expect(refusal('GET', 'https://evil.example/s')).toBe('Only paths on www.amazon.com are sent')
    expect(refusal('GET', '//evil.example/s')).toBe('Only paths on www.amazon.com are sent')
    expect(refusal('GET', 's')).toBe('Only paths on www.amazon.com are sent')
    expect(refusal('GET', '/gp/buyagain', 'x=1')).toBe('A GET carries no body')
    expect(refusal('GET', '/gp/buyagain', '')).toBeNull()
  })

  test('a body that starts a purchase is refused, whatever the path', () => {
    expect(refusal('POST', '/cart/ref=ord_cart_shr', 'anti-csrftoken-a2z=x&proceedToRetailCheckout=Proceed+to+checkout')).toBe(NEVER_SENT)
    expect(refusal('POST', '/cart/add-to-cart', 'items%5B0.base%5D%5Basin%5D=B000000001&submit.buy-now=1')).toBe(NEVER_SENT)
    expect(refusal('POST', '/cart/add-to-cart', 'buyNow=1')).toBe(NEVER_SENT)
    expect(refusal('POST', '/cart/localmarket/update', 'payload=%7B%7D&actionType=place-order')).toBe(NEVER_SENT)
    expect(refusal('POST', '/cart/localmarket/update', 'placeYourOrder1=1')).toBe(NEVER_SENT)
    expect(refusal('POST', '/cart/localmarket/update', '{"turbo":true}')).toBe(NEVER_SENT)
  })

  test('encoding does not hide a purchase field: a malformed escape beside it, double encoding, or a JSON escape', () => {
    expect(refusal('POST', '/cart/ref=ord_cart_shr', 'pro%63eed%54oRetail%43heckout=1&note=100%')).toBe(NEVER_SENT)
    expect(refusal('POST', '/cart/ref=ord_cart_shr', 'x=%zz&proceedT%6fRetailCheckout=1')).toBe(NEVER_SENT)
    expect(refusal('POST', '/cart/ref=ord_cart_shr', 'pro%2563eedToRetailCheckout=1')).toBe(NEVER_SENT)
    expect(refusal('POST', '/cart/localmarket/update', '{"actionType":"\\u0063heckout"}')).toBe(NEVER_SENT)
    expect(plainText('a+b%2541')).toBe('a bA')
  })

  test("a body that only names its marketplace is let through", () => {
    const body = JSON.stringify({ almCardContextJson: JSON.stringify({ deviceTypeId: 'desktop', marketplaceId: 'ATVPDKIKX0DER' }) })
    expect(refusal('POST', '/acp/buy-again-grid-desktop/instance-1/getGridAsins', body)).toBeNull()
  })
})

describe('landedOutside', () => {
  test("a product's page is handed back whatever the product is called, and nothing else is", () => {
    for (const path of NAMED_PRODUCTS) expect([path, landedOutside(`https://www.amazon.com${path}`)]).toEqual([path, false])
    for (const path of NOT_A_NAME.filter((path) => !path.startsWith('/ap/'))) {
      expect([path, landedOutside(`https://www.amazon.com${path}`)]).toEqual([path, true])
    }
  })

  test('an answer that ended at checkout or another site is not handed back; one that ended at sign-in is', () => {
    expect(landedOutside('https://www.amazon.com/checkout/entry/cart')).toBe(true)
    expect(landedOutside('https://www.amazon.com/check%6fut/entry/cart')).toBe(true)
    expect(landedOutside('https://evil.example/')).toBe(true)
    expect(landedOutside('not an address')).toBe(true)
    expect(landedOutside('https://www.amazon.com/gp/buyagain')).toBe(false)
    expect(landedOutside('https://www.amazon.com/ap/signin?openid.return_to=x')).toBe(false)
  })
})
