/*
 * The lines the sign-in gate draws under the wordmark in iPhone sign-in's in-between steps, unless the app gives its own.
 * Here, with no React, since the server's sign-in record prints them too (record-names.ts).
 */

/** The line under the wordmark on the page Apple's sheet opens, while it goes to Google, unless the app gives its own. */
export const OPENING_GOOGLE = 'Opening Google.';
/** The line under the wordmark in the iPhone app, from the tap until the app's screen, unless the app gives its own. */
export const SIGNING_IN_WITH_GOOGLE = 'Signing in with Google.';
/** The same two lines for Microsoft. */
export const OPENING_MICROSOFT = 'Opening Microsoft.';
export const SIGNING_IN_WITH_MICROSOFT = 'Signing in with Microsoft.';
