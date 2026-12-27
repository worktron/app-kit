# Amazon search pages

The result and "no results" pages keep the structure of search pages recorded from a real account: the elements, ids, classes and data attributes the reader uses, with made-up products, prices, product numbers, tokens and names in place of the real ones. `refused.html` keeps the structure of a page fetched with no cookies at all, which holds nothing about anyone. The repository is public, so `test/amazon-search.test.ts` holds that every product here is a stand-in.

| Page | Recorded as |
| --- | --- |
| `search-fresh.html` | Amazon Fresh's search, `searchPath('Amazon Fresh', words)`, signed in, recorded 2026-10-22, 2026-12-20 and 2026-12-26 (pictures and ratings): an ad bought before, and a plain result with no add button. |
| `search-wholefoods.html` | Whole Foods Market's search, signed in, recorded 2026-11-21, 2026-12-20 and 2026-12-26 (pictures and ratings): the brand in a heading of its own above the product link's. |
| `no-results-fresh.html`, `no-results-wholefoods.html` | Each grocery store's search for something it does not have, signed in, recorded 2026-12-20, twice at each store: for made-up words, and for something grocery stores do not sell. All four had the same message and no result. |
| `refused.html` | What Amazon answered a search with no cookies and none of a browser's headers on 2026-12-20: status 503, "Sorry! Something went wrong!". |

## What marks a search page

- **The store searched**: the department selected in the header's search box, `#searchDropdownBox option[selected]`: `search-alias=amazonfresh`, `search-alias=wholefoods`, or `search-alias=aps` for all of Amazon. On every search page recorded (11). Any department that is not a grocery store's counts as regular Amazon.
- **A result**: `[data-component-type="s-search-result"]` with a product number in `data-asin`.
- **No results**: a message reading "No results for your search query in Amazon Fresh." whose widget is named `messaging-messages-no-results-aps-fallback`, in its class as `widgetId=`. The reader looks for a widget name starting `messaging-messages-no-results`. On none of the 7 pages recorded with results.
- **Signed out**: the header's account line reads "Hello, sign in", as on a cart page (`test/fixtures/amazon-cart/README.md`).
- **An ad**: "Sponsored" in the result's text. **Can be added**: the result has an `items[0.base][offerListingId]` field.
- **The product's picture**: `img.s-image` inside `[data-cy="image-container"]`, on all 91 results of the four searches recorded on 2026-12-26, two at each grocery store. Its address is `https://m.media-amazon.com/images/I/<id>._AC_UL320_.jpg`, on those pages with `/images/W/<a name>` before `/images/I/`. Without that part the picture server gave the same file, byte for byte, and with `_AC_UL480_` a larger one. 66 of the 91 held a second `img.s-image` after it, a badge's logo inside `[data-cy="s-pc-faceout-badge"]`, which is not read.
- **The rating**: "4.7 out of 5 stars" in `[data-cy="reviews-ratings-slot"] .a-icon-alt`, and the number of ratings in a link's label, `aria-label="16,887 ratings"`. Both on all 91.

## A search that matches little

- **A grocery store can answer with ads alone.** Amazon Fresh, asked on 2026-12-20 for a real word beside a made-up one, gave 7 results, every one an ad, and no "No results" message. They read as 7 sponsored results.
- **Regular Amazon gave no "No results" page for made-up words.** On 2026-12-20 it gave 8 results, every one an ad for something else, with no message. They read as 8 sponsored results, so a caller that wants only what Amazon found leaves the sponsored ones out.

## What is not known

- **A result with one rating, or with none, has not been recorded.** "1 rating" is read as one; a result with no stars or no count reads as a null rating.
- **Regular Amazon's pictures and ratings have not been recorded.** They are read by the same marks, and are null where those are missing.
- **A search page shown signed out has not been recorded.** It is expected to have the same header as every other page Amazon shows signed out, which the reader throws on first, whatever results are below it.
- **A "No results" page of regular Amazon has not been recorded**, nor one that also holds results. A page with the message reads as no results, whatever else is on it.
- **A robot check (a page asking for typed characters) has not been recorded.** It names no store searched, so it would throw `NotTheSearch` with the kind `not-this-search`.
