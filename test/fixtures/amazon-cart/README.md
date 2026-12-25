# Amazon cart pages

The cart pages keep the structure of cart pages recorded from a real account (regular Amazon, Amazon Fresh and Whole Foods Market on 2026-10-22, Amazon Fresh and Whole Foods Market again on 2026-11-05, all three again on 2026-11-16 for the subtotal and free-delivery box): the elements, ids and data attributes the reader uses, with made-up products, prices, product numbers, line ids, tokens, names, towns and ZIP codes in place of the real ones. The signed-out pages and `refused.html` keep the structure of pages fetched on 2026-11-05 with no cookies at all, which hold nothing about anyone. The repository is public, so `test/amazon-cart.test.ts` holds that every number and product here is a stand-in.

| Page | Recorded as |
| --- | --- |
| `cart-fresh.html`, `cart-wholefoods.html` | A grocery store's own cart page, `cartPath(store)`, signed in, with lines. Each checkout box has its subtotal and a full free-delivery bar; Fresh's also has the original subtotal struck through. |
| `cart-regular.html` | Regular Amazon's cart page, signed in, with a line, a saved-for-later item and both grocery carts shown collapsed, each collapsed box with its own subtotal and free-delivery box (as recorded 2026-11-16). |
| `signed-out-cart.html` | Regular Amazon's cart page with no cookies. Amazon Fresh's cart page with no cookies redirects here too. |
| `signed-out-grocery.html` | Whole Foods Market's cart page with no cookies: a page with no cart on it. |
| `refused.html` | What Amazon answered a request with too few of a browser's headers: status 406, "Page Not Found". |
| `product-fresh.html` | Amazon Fresh's page of a product it sells, `productPath(asin, 'Amazon Fresh')`, signed in, recorded 2026-10-22 and 2026-11-05: its add button's data, and a form that only adds to a list. |
| `product-regular.html` | Regular Amazon's page of a product it sells, signed in, recorded 2026-10-22 and 2026-11-05: the add form, whose own address also takes Buy Now, and a second form for Subscribe & Save. Its canonical link is `/clp/<product>`, as recorded. Its price block is there twice, once for buying it once and once for Subscribe & Save, the latter with a hidden third price. |
| `product-grocery-on-regular.html` | Regular Amazon's page of an Amazon Fresh product, signed in, recorded 2026-11-05: a delivery form whose `cartType` is `LOCAL_MARKET`, the same price block twice, naming no way to buy, and Whole Foods Market's pickup button. |
| `product-not-sold.html` | Whole Foods Market's page of a product it does not sell, signed in, recorded 2026-11-05: the title and canonical link, with no add button and no add form. |
| `fresh-add-answer.json` | Amazon Fresh's answer to its add button's request, recorded 2026-10-22, with the same shape at both grocery stores on 2026-11-21: the whole cart's lines under `clientResponseModel.items`, and `addSuccessful`. |
| `product-signed-out.html` | Regular Amazon's product page with no cookies, fetched 2026-11-05: the whole add form, under a header reading "Hello, sign in". |

## What marks each store's cart

- **A grocery cart** (Amazon Fresh, Whole Foods Market): the page has one expanded grocery cart, `#sc-expanded-cart-localmarket`, and its checkout box (`#sc-fresh-buy-box` for Fresh, `#sc-alm-buy-box` for Whole Foods) carries the store's brand id as `data-brand-id` and Amazon's count of items as `data-quantity`, with a hidden `almBrandId` input holding the brand id again. Regular Amazon's cart page shows both grocery carts collapsed, each with the same kind of checkout box and input, which is why only the expanded cart counts.
- **Regular Amazon's cart**: the page has its active cart, `#sc-active-cart`, with Amazon's count of items as `data-cart-total-item-count`.
- **Signed out**: the header's account line reads "Hello, sign in". It is checked first, since a signed-out regular cart page has an active cart too, empty.

## A grocery cart's subtotal and free delivery

Both sit inside the expanded grocery cart's checkout box (`#sc-fresh-buy-box` or `#sc-alm-buy-box`), in its form. Regular Amazon's page has the same elements, with the same ids and classes, inside each collapsed grocery cart's box, so they are never looked up page-wide.

- **The subtotal**: `#sc-subtotal-amount-buybox`, after Amazon's item discounts. The original is `#sc-original-subtotal-amount-buybox`, struck through, and the discount `#sc-estimated-savings-amount-buybox`; neither is read.
- **Free delivery**: `.sc-fresh-delivery-threshold` holds a progress bar with `data-progress-percentage`, the amount in `.sc-localmarket-progress-subtotal`, and "Nice! You get FREE delivery" in a success alert once the bar is full. Recorded 2026-11-16 on both grocery carts, each with a full bar; the fixtures' amounts are stand-ins.

## A line Amazon says is unavailable

Recorded 2026-11-16 on Amazon Fresh: the page said "1 item is unavailable." above the lines, and Amazon's count was one less than the lines' quantities added up, so Amazon does not count the unavailable line. The unavailable line is an ordinary line to its attributes: `data-itemtype="active"`, a price, a quantity, and `data-outofstock="0"` like every other line, so no attribute marks it. Inside it are marks the reader could use, none of which any other line had: its content is wrapped in `.sc-list-item-content-removed`, it holds an anchor `#out-of-stock` and a `.out-of-stock-item-information` block, a "See similar items" link with the class `alm-oos-see-similar`, and an inline warning box reading "Currently unavailable". `readCart` reads it as a line like the others; telling it apart is not done yet.

## What marks a product's page

- **The product's own page**: its canonical link ends in the product number, on every product page recorded, the not-sold page included. The hidden `ASIN` input is not a mark: the not-sold page has none.
- **What it can be added as**: a grocery store's button carries its request as `data-fresh-add-to-cart`, JSON naming the product (`asin`) and the store (`brandId`). Regular Amazon's form, `#addToCart`, carries the offer (`items[0.base][offerListingId]`), the token and the client name, and no `cartType`; a grocery delivery form on the same page has `cartType`.
- **Its price**: `#corePriceDisplay_desktop_feature_div`, once for each way to buy it, each marked `data-csa-c-buying-option-type`: `NEW` for buying it once and `SNS` for Subscribe & Save on both regular pages recorded, and no mark on a grocery product's. The price to pay is `.priceToPay`, in pieces for the eye; its `.a-offscreen` copy is blank on the regular pages and filled on the grocery ones. `.basisPrice` is the list price and `.pricePerUnit` the price per count. The first add form's `items[0.base][customerVisiblePrice][amount]` is the same price as the `NEW` block's.
- **Signed out**: the header's account line reads "Hello, sign in", as on a cart page.

## What is not known

- **A free-delivery bar that is not full has not been recorded.** The amount beside a part-full bar may be the amount delivery is free from, the cart's progress toward it, or the dollars still to go. `readCart` counts a reading only when the bar and the numbers agree (a full bar with the amount at or below the subtotal, or a short bar with the amount above the subtotal and the bar the subtotal's share of it, within 2 points, but not also its share of the subtotal plus the amount, as the dollars still to go would give), and gives `freeDelivery: null` otherwise, including for a small cart, where the two readings give nearly the same bar. The first short bar recorded settles it. Nor have other delivery terms: without Amazon's grocery delivery subscription, Amazon Fresh is said to be free from a higher amount with fees below it, and Whole Foods Market to have no free-delivery amount, which reads as null.
- **Regular Amazon's own subtotal is on the page but not read.** On 2026-11-16 its checkout box, `#sc-buy-box`, had its own `#sc-subtotal-amount-buybox`. The fixture does not hold it, and `readCart` gives `subtotal: null` for regular Amazon until one is recorded and tested.

- **An empty grocery cart has never been recorded.** Both grocery carts held items at every recording. Whether its page still has the expanded grocery cart, and whether that still has a checkout box naming the store, is unknown. If it does, `readCart` reads it as a cart with no lines. If the checkout box is gone, `readCart` throws `NotTheCart` with the kind `may-be-empty`, rather than guessing that the cart is empty, as long as the page has a grocery cart page's frame, `#sc-cart-above-actions`, and no cart line, of that store or another. That frame was on all 41 grocery cart pages recorded signed in and on none of the 3 regular ones. Recording one, with `amazon-connector raw GET '/cart/localmarket?almBrandId=<brand id>' --save <name>` after a grocery checkout, settles it.
- **A grocery add that failed has not been recorded.** Every answer recorded says `"addSuccessful": true`. `readGroceryAddAnswer` confirms an add only on that, so an answer without it, whatever its shape, is not a confirmation.
- **An empty regular cart has been seen only signed out.** Signed out, the active cart is there with a count of 0 and "Your Amazon Cart is empty". A signed-in empty regular cart is expected to be the same without the sign-in, and to read as a cart with no lines, but it has not been recorded.
- **A robot check (a page asking for typed characters) has not been recorded.** It has neither cart's mark, so it throws `NotTheCart` with the kind `not-this-cart`, the same as any page without one, and no canonical link ending in a product number, so `addRequest` throws `NotTheProduct` with the kind `not-this-product`.
- **A product with a price range, only a used offer, only Subscribe & Save, or only other sellers has not been recorded.** `productPrice` is null for each by its own rule as long as the page marks its ways to buy: it takes only one price, marked `NEW` when the page marks any, on a page whose add form has an offer. A page that marks none has its one price read, so a used offer on such a page would read as the price.
- **A product out of stock at regular Amazon has not been recorded.** Whether its page keeps an offer in the add form is unknown; if it does, `addRequest` gives the request and Amazon's answer says it was not added.
- **A product whose page Amazon sends to another variant** (a size or color the person did not pick) has not been recorded. Its canonical link would name the other product, so `addRequest` throws rather than adding something else.
