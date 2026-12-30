/*
 * The MUI theme for each of the kit's looks, built from the tokens file (app-kit/look), so a web app picks its look as a
 * menu bar app does and keeps no copy of the colors. An app passes its look, in plain its accent and its paper with its
 * highlight if it sets them, and any options of its own; the kit builds the theme, since MUI computes the palette, the
 * typography and the color schemes only from createTheme's first argument and merges later ones raw, so a palette
 * passed after would never get its light, dark and contrast colors worked out.
 */
import type { InputLabelOwnProps } from '@mui/material/InputLabel';
import { createTheme, type CssVarsTheme, type Theme, type ThemeOptions } from '@mui/material/styles';
import { BOOK_SIZES, CONSOLE, CONSOLE_SIZES, FONTS, PLAIN_SIZES, plainColors, type Colors, type Look, type PlainChoices, type Role } from '../look';
import { rem } from './fields';
import { SCHEME_ATTRIBUTE } from './first-paint.js';

type Options = Record<string, unknown>;

/** `extra` merged into `base`, object into object; anything else in `extra` replaces what `base` has. */
function merge(base: Options, extra: Options): Options {
  const out: Options = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    const under = out[key];
    out[key] = isPlainObject(under) && isPlainObject(value) ? merge(under, value) : value;
  }
  return out;
}

const isPlainObject = (value: unknown): value is Options =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/**
 * The look's MUI theme, with the app's own `options` merged into the kit's before MUI computes it, so an app's
 * components, breakpoints or a color of its own all take part. Pass it to ThemeProvider. Both looks follow the system's
 * light or dark setting through CSS variables, so under them `theme.palette` holds the light values only: code that
 * reads a color in JavaScript reads `theme.vars.palette`. A text field's size on a phone is still the app's to set:
 * pass `{ components: fieldsNeverZoom }` as `options`.
 */
export function lookTheme(look: Look = { name: 'plain' }, options: ThemeOptions = {}): Theme & Pick<CssVarsTheme, 'colorSchemes' | 'generateStyleSheets'> {
  const kit = look.name === 'console' ? consoleOptions() : plainOptions(look);
  return createTheme(merge(kit, options as Options) as ThemeOptions) as Theme & Pick<CssVarsTheme, 'colorSchemes' | 'generateStyleSheets'>;
}

/** The palette key under which both themes hold every one of the look's colors, so MUI writes a variable for each role. */
const LOOK_KEY = 'look';

/**
 * Every role of the look as the CSS variable the theme writes for it, `var(--mui-palette-look-<role>)`, which takes
 * the light or the dark value with the system's setting. For an app whose code names colors by role, in place of a
 * fixed object of hex values: `color: colorVariables.secondary`. A see-through tint is
 * `color-mix(in srgb, ${colorVariables.info} 30%, transparent)`, never hex digits added on the end.
 */
export const colorVariables = Object.fromEntries(
  (Object.keys(CONSOLE.dark) as Role[]).map((role) => [role, `var(--mui-palette-${LOOK_KEY}-${role})`]),
) as Record<Role, string>;

/**
 * A work's own title in the book face, 36 regular, as an `sx` or `styled()` style: `<Typography component="h1"
 * sx={bookTitle}>`. Plain objects rather than Typography variants, so no app's types promise a variant its theme lacks.
 */
export const bookTitle = {
  fontFamily: FONTS.book,
  fontSize: rem(BOOK_SIZES.title),
  fontWeight: BOOK_SIZES.titleWeight,
  lineHeight: BOOK_SIZES.titleLineHeight,
  letterSpacing: `${BOOK_SIZES.titleLetterSpacing}em`,
} as const;

/**
 * A work's reading text in the book face, its About, its story or a script: 17 at a line height of 1.6, at most 62 of
 * the face's zeros wide, about 78 characters a line. `sx={[readingText, { mt: 2 }]}` adds to it.
 */
export const readingText = {
  fontFamily: FONTS.book,
  fontSize: rem(BOOK_SIZES.reading),
  lineHeight: BOOK_SIZES.readingLineHeight,
  maxWidth: `${BOOK_SIZES.readingWidth}ch`,
} as const;

function palette(colors: Colors) {
  return {
    [LOOK_KEY]: { ...colors },
    primary: { main: colors.info },
    secondary: { main: colors.secondary },
    success: { main: colors.ok },
    warning: { main: colors.warn },
    error: { main: colors.error },
    info: { main: colors.info },
    background: { default: colors.bg, paper: colors.surface },
    text: { primary: colors.text, secondary: colors.secondary, disabled: colors.muted },
    divider: colors.border,
    action: { hover: colors.hover },
  };
}

/** The plain look: the system typeface on the paper, no boxes or shadows, actions as words in the accent, and the kit's switch, menu and field. */
function plainOptions(choices: PlainChoices): Options {
  const { light, dark } = plainColors(choices);
  const size = PLAIN_SIZES;
  const line = `${size.line}px solid var(--mui-palette-divider)`;
  // What the keyboard is on, outlined as the look draws it in an extension (extension/look.css). With the ripple off MUI
  // draws nothing there, and the theme's own `focusVisible` would change rows, menus and the switch's drawing too.
  const keyboardFocus = { outline: '2px solid var(--mui-palette-primary-main)', outlineOffset: 2 };
  return {
    // Dark is chosen by the mark on the page's root that MUI sets from the stored mode and the first frame sets before it,
    // rather than by the device's setting alone, so a choice of Light or Dark wins (AppearanceSetting).
    cssVariables: { colorSchemeSelector: SCHEME_ATTRIBUTE },
    colorSchemes: { light: { palette: palette(light) }, dark: { palette: palette(dark) } },
    typography: {
      fontFamily: FONTS.plain,
      fontSize: size.body,
      body1: { fontSize: rem(size.body), lineHeight: size.lineHeight },
      body2: { fontSize: rem(size.small), lineHeight: size.lineHeight },
      h6: { fontSize: rem(size.titleWindow), fontWeight: size.strongWeight, lineHeight: 1.3 },
      subtitle1: { fontSize: rem(size.body), fontWeight: size.strongWeight, lineHeight: size.lineHeight },
      // A section's label.
      overline: {
        fontSize: rem(size.label),
        fontWeight: size.labelWeight,
        lineHeight: size.lineHeight,
        letterSpacing: 0,
        textTransform: 'none',
        color: 'var(--mui-palette-text-disabled)',
      },
      button: { fontSize: rem(size.body), fontWeight: size.strongWeight, textTransform: 'none', letterSpacing: 0 },
    },
    shape: { borderRadius: size.fieldCorner },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          // The paper reaches past the page's end, where a short page or an overscroll shows the root.
          html: { backgroundColor: 'var(--mui-palette-background-default)' },
          body: { scrollbarWidth: 'thin', scrollbarColor: 'var(--mui-palette-divider) transparent' },
        },
      },
      // No boxes or cards: a paper sits on the page's own paper.
      MuiPaper: { defaultProps: { elevation: 0 }, styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiCard: { styleOverrides: { root: { boxShadow: 'none', backgroundColor: 'transparent' } } },
      MuiAppBar: { defaultProps: { elevation: 0, color: 'inherit' }, styleOverrides: { root: { borderBottom: line } } },
      // An action is a word in the accent, a removal one in the error color, with nothing filled. It keeps its size beside
      // a row's text, and wraps, inside an address too, only when it is wider than its box, as a button naming an account
      // can be on a phone. Only a text Button is a word: an outlined or filled one, such as the update line's Update for a
      // release, keeps MUI's padding and its fill under the pointer.
      MuiButton: {
        defaultProps: { variant: 'text', disableElevation: true, disableRipple: true },
        styleOverrides: {
          root: {
            maxWidth: '100%',
            flexShrink: 0,
            overflowWrap: 'anywhere',
            textAlign: 'start',
            '&.Mui-focusVisible': keyboardFocus,
          },
          text: {
            minWidth: 0,
            padding: 0,
            '&:hover': { backgroundColor: 'transparent', textDecoration: 'underline' },
          },
        },
      },
      MuiDivider: { styleOverrides: { root: { borderColor: 'var(--mui-palette-divider)' } } },
      // One row shape: at least a window's row height, a hairline below, no side padding of its own, and what goes on
      // the right (a status word, an action, a switch, a menu) as a child after the text, 12 from it, which a long
      // action needs: MUI's secondaryAction sits over the row and keeps only 48 pixels clear for it.
      MuiListItem: {
        styleOverrides: {
          root: {
            minHeight: size.rowWindow,
            gap: 12,
            paddingTop: size.rowPadding,
            paddingBottom: size.rowPadding,
            paddingLeft: 0,
            paddingRight: 0,
            borderBottom: line,
          },
        },
      },
      // A selected menu item or list row fills with the highlight, the color the kit checked the text against, in place
      // of MUI's tint of the accent.
      MuiMenuItem: { styleOverrides: { root: { '&.Mui-selected, &.Mui-selected:hover': { backgroundColor: 'var(--mui-palette-action-hover)' } } } },
      MuiListItemButton: { styleOverrides: { root: { '&.Mui-selected, &.Mui-selected:hover': { backgroundColor: 'var(--mui-palette-action-hover)' } } } },
      MuiListItemText: {
        styleOverrides: { root: { margin: 0 }, secondary: { fontSize: rem(size.small), marginTop: 2 } },
      },
      // The switch: 28 by 16, a muted outline and knob when off, the accent with a paper knob when on.
      MuiSwitch: {
        defaultProps: { disableRipple: true },
        styleOverrides: {
          root: { width: size.switchWidth, height: size.switchHeight, padding: 0, overflow: 'visible' },
          switchBase: {
            padding: (size.switchHeight - size.switchKnob) / 2,
            color: 'var(--mui-palette-text-disabled)',
            '&:hover': { backgroundColor: 'transparent' },
            '&.Mui-checked': {
              transform: `translateX(${size.switchWidth - size.switchHeight}px)`,
              color: 'var(--mui-palette-background-default)',
              '& + .MuiSwitch-track': { backgroundColor: 'var(--mui-palette-primary-main)', borderColor: 'var(--mui-palette-primary-main)', opacity: 1 },
            },
            // MUI's own fade for a switch that cannot be changed, said again after the full accent above, which weighs the same.
            '&.Mui-disabled + .MuiSwitch-track': { opacity: 'var(--mui-opacity-switchTrackDisabled)' },
            // Around the whole switch, where the keyboard's own element is the knob's.
            '&.Mui-focusVisible + .MuiSwitch-track': keyboardFocus,
          },
          thumb: { width: size.switchKnob, height: size.switchKnob, boxShadow: 'none' },
          track: {
            boxSizing: 'border-box',
            borderRadius: size.switchHeight / 2,
            border: `${size.line}px solid var(--mui-palette-text-disabled)`,
            backgroundColor: 'transparent',
            opacity: 1,
          },
        },
      },
      // A text field in a hairline box, its corners 4.
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            fontSize: rem(size.small),
            '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--mui-palette-divider)' },
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--mui-palette-text-disabled)' },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--mui-palette-primary-main)', borderWidth: size.line },
            // MUI's own colors for a field in error and one that cannot be changed, said again after the two above, which
            // weigh the same: neither the pointer nor typing takes them away.
            '&.Mui-error .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--mui-palette-error-main)' },
            '&.Mui-disabled .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--mui-palette-action-disabled)' },
          },
          input: { padding: `${size.fieldPaddingVertical}px ${size.fieldPaddingHorizontal}px` },
          // A multi-line field pads its text area as a one-line field pads its input, so MUI's own root padding goes.
          multiline: { padding: 0 },
          // The gap cut in the line for a risen label starts where the label does, 10 in, where MUI's starts at 14
          // (its 8 of padding, the 1 of the line and the gap's own 5).
          notchedOutline: { padding: `0 ${size.fieldPaddingHorizontal - 6}px` },
        },
      },
      // A text field's label, at the field's text size: at rest it sits where the typed text will, and risen it sits
      // centered on the top line in its gap, where MUI places it for its own taller field.
      MuiInputLabel: {
        styleOverrides: {
          root: ({ ownerState }: { ownerState: Pick<InputLabelOwnProps, 'shrink' | 'variant'> }) =>
            ownerState.variant === 'outlined'
              ? {
                  fontSize: rem(size.small),
                  ...(ownerState.shrink
                    ? {
                        transform: `translate(${size.fieldPaddingHorizontal}px, -0.54em) scale(0.75)`,
                        maxWidth: `calc((100% - ${2 * size.fieldPaddingHorizontal}px) / 0.75)`,
                      }
                    : {
                        transform: `translate(${size.fieldPaddingHorizontal}px, ${size.fieldPaddingVertical}px) scale(1)`,
                        maxWidth: `calc(100% - ${2 * size.fieldPaddingHorizontal}px)`,
                      }),
                }
              : {},
        },
      },
      // A search box with suggestions takes the same compact box as any field, so its label fits it too; the right
      // side stays MUI's, room for its buttons.
      MuiAutocomplete: {
        styleOverrides: {
          root: {
            '& .MuiOutlinedInput-root, & .MuiOutlinedInput-root.MuiInputBase-sizeSmall': {
              paddingTop: size.fieldPaddingVertical,
              paddingBottom: size.fieldPaddingVertical,
              paddingLeft: size.fieldPaddingHorizontal,
              '& .MuiAutocomplete-input': { padding: 0 },
            },
          },
        },
      },
      // A menu that reads as text: <Select variant="standard">, its choice over a hairline.
      MuiInput: {
        styleOverrides: {
          underline: {
            '&::before': { borderBottom: line },
            '&:hover:not(.Mui-disabled, .Mui-error)::before': { borderBottom: `${size.line}px solid var(--mui-palette-text-disabled)` },
            '&::after': { borderBottomWidth: size.line },
          },
        },
      },
      MuiLink: { defaultProps: { underline: 'hover' } },
    },
  };
}

/**
 * The console look: the console apps' theme, JetBrains Mono on near-black in dark and on neutral greys in light, body
 * text at 14 and smaller text at 13.
 */
function consoleOptions(): Options {
  const mono = FONTS.console;
  const line = 'var(--mui-palette-divider)';
  const surface = 'var(--mui-palette-background-paper)';
  return {
    // Dark is chosen by the mark on the page's root that MUI sets from the stored mode and the first frame sets before it,
    // rather than by the device's setting alone, so a choice of Light or Dark wins (AppearanceSetting).
    cssVariables: { colorSchemeSelector: SCHEME_ATTRIBUTE },
    colorSchemes: { light: { palette: palette(CONSOLE.light) }, dark: { palette: palette(CONSOLE.dark) } },
    typography: {
      fontFamily: mono,
      fontSize: CONSOLE_SIZES.body,
      body1: { fontSize: rem(CONSOLE_SIZES.webBody), lineHeight: 1.55 },
      body2: { fontSize: rem(CONSOLE_SIZES.webSmall), lineHeight: 1.5 },
      h3: { fontWeight: 700 },
      h4: { fontWeight: 600 },
      h5: { fontWeight: 600 },
      h6: { fontWeight: 600 },
      button: { textTransform: 'none' },
    },
    shape: { borderRadius: 3 },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          html: { backgroundColor: 'var(--mui-palette-background-default)' },
          body: { scrollbarWidth: 'thin', scrollbarColor: `${line} var(--mui-palette-background-default)` },
          a: { textDecoration: 'none' },
        },
      },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiAppBar: { styleOverrides: { root: { backgroundColor: surface, borderBottom: `1px solid ${line}` } } },
      MuiCard: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
            backgroundColor: surface,
            boxShadow: 'none',
            border: `1px solid ${line}`,
            transition: 'border-color 0.15s ease',
            '&:hover': { borderColor: colorVariables.borderHi },
          },
        },
      },
      MuiButton: {
        styleOverrides: {
          root: { textTransform: 'none', fontWeight: 500, fontFamily: mono, fontSize: rem(CONSOLE_SIZES.webSmall) },
          contained: { boxShadow: 'none', '&:hover': { boxShadow: 'none' } },
          // The accent at 31% and 8%, as the hex 50 and 15 the console apps wrote after it.
          outlined: {
            borderColor: 'rgba(var(--mui-palette-primary-mainChannel) / 0.31)',
            '&:hover': { borderColor: 'var(--mui-palette-primary-main)', backgroundColor: 'rgba(var(--mui-palette-primary-mainChannel) / 0.08)' },
          },
        },
      },
      MuiChip: { styleOverrides: { root: { fontWeight: 500, fontFamily: mono } } },
      MuiDialog: { styleOverrides: { paper: { backgroundColor: surface, backgroundImage: 'none', border: `1px solid ${line}` } } },
      MuiDivider: { styleOverrides: { root: { borderColor: line } } },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            fontFamily: mono,
            fontSize: rem(CONSOLE_SIZES.small),
            borderRadius: 3,
            backgroundColor: colorVariables.surfaceHi,
            border: `1px solid ${line}`,
            color: 'var(--mui-palette-text-primary)',
          },
        },
      },
      MuiLinearProgress: { styleOverrides: { root: { backgroundColor: line, borderRadius: 2 } } },
    },
  };
}
