import { useEffect, useId, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { Box, Button, Divider, ListSubheader, Menu, MenuItem, Typography } from '@mui/material';
import { opensElsewhere, useNavigate } from './RowLink';
import { currentSession } from './sign-in/current';
import { usePerson, useSignOut } from './sign-in/SignInGate';

/** One of the app's own items in the account menu: a link to one of its screens, or an act. */
export type AccountMenuItem = { label: string; href: string } | { label: string; onSelect: () => void };

/** How far the pointer moves from where it rested before a row under it may paint as hovered. */
export const POINTER_REACH_PX = 16;

/**
 * Whether the pointer has moved with intent since the menu opened or a key was last pressed, as practices' interface
 * rules ask: a pointer resting where a row appears paints nothing, and a hand's nudge of a few pixels is no move.
 */
function usePointerReached(open: boolean) {
  const [reached, setReached] = useState(false);
  const rest = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const restart = () => {
      rest.current = null;
      setReached(false);
    };
    restart();
    window.addEventListener('keydown', restart, true);
    return () => window.removeEventListener('keydown', restart, true);
  }, [open]);
  const onPointerMove = (e: PointerEvent) => {
    const at = { x: e.screenX, y: e.screenY };
    if (!rest.current) rest.current = at;
    else if (Math.hypot(at.x - rest.current.x, at.y - rest.current.y) >= POINTER_REACH_PX) setReached(true);
  };
  return { reached, onPointerMove };
}

/** One sign-in on this page: who, and since when, so the same person signed in again is another. */
function signInNow(): string | null {
  const session = currentSession();
  return session?.personId ? `${session.signedInAt} ${session.personId}` : null;
}

/** The sign-in whose Sign out waits for the app's answer. Kept outside the menu, since an app may draw its bar again meanwhile. */
let asked: string | null = null;

/**
 * Asks the app, then signs out unless it said no. An app's function that fails says neither, and signing out goes ahead:
 * the person asked for it, and one that failed every time would leave them no way out. The answer is for the sign-in it
 * was asked about: once that has ended it does nothing, whoever is signed in since.
 */
async function askThenSignOut(beforeSignOut: () => boolean | Promise<boolean>, signOut: () => void): Promise<void> {
  const about = signInNow();
  if (about === null || asked === about) return;
  asked = about;
  let agreed = true;
  try {
    agreed = await beforeSignOut();
  } catch (error) {
    console.error('[app-kit] beforeSignOut failed, so signing out goes ahead:', error);
  }
  if (asked === about) asked = null;
  if (agreed && signInNow() === about) signOut();
}

export interface AccountMenuProps {
  /** The app's own items, between who is signed in and Sign out: Settings, Diagnostics, a profile to switch to. */
  items?: AccountMenuItem[];
  /** What opens the menu: the word Account, or the first letter of the person's name or address in a circle. */
  button?: 'word' | 'initial';
  /** The person's name above the address, when the provider knows it. On unless false. */
  showName?: boolean;
  /**
   * Asked when Sign out is pressed, before the session ends: true signs out, false leaves the person signed in with
   * nothing changed. A press while an answer is awaited does not ask again. One that throws or rejects is logged and
   * signs out, so an app that wants the person kept in when something fails catches it and answers false.
   */
  beforeSignOut?: () => boolean | Promise<boolean>;
}

/**
 * A quiet button at the right end of the app's bar, with a menu that says who is signed in, the app's own items and
 * Sign out. It draws nothing where there is no Sign out: outside the sign-in gate, or with no sign-in provider. An app
 * that wants Sign out somewhere else uses `useSignOut` and `usePerson` itself.
 */
export function AccountMenu({ items = [], button = 'word', showName = true, beforeSignOut }: AccountMenuProps) {
  const signOut = useSignOut();
  const person = usePerson();
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const menuId = useId();
  const pointer = usePointerReached(Boolean(anchor));
  if (!signOut) return null;
  const email = person?.email ?? null;
  const name = showName ? (person?.name ?? null) : null;
  const initial = (person?.name || email || '').trim().charAt(0).toUpperCase();
  const close = () => setAnchor(null);
  const follow = (href: string) => (e: MouseEvent<HTMLElement>) => {
    close();
    if (!navigate || opensElsewhere(e)) return;
    e.preventDefault();
    navigate(href);
  };
  return (
    <>
      <Button
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-label="Account"
        aria-haspopup="menu"
        aria-expanded={anchor ? 'true' : undefined}
        aria-controls={anchor ? menuId : undefined}
        sx={{ color: 'text.secondary', fontWeight: 'normal', '@media (pointer: coarse)': { minHeight: 44, minWidth: 44 } }}
      >
        {button === 'initial' && initial ? (
          <Box
            component="span"
            sx={{
              width: 28,
              height: 28,
              borderRadius: '50%',
              border: 1,
              borderColor: 'divider',
              display: 'grid',
              placeItems: 'center',
              typography: 'body2',
              lineHeight: 1,
            }}
          >
            {initial}
          </Box>
        ) : (
          'Account'
        )}
      </Button>
      <Menu
        id={menuId}
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{
          // A hairline and no shadow, as the plain look draws everything.
          paper: {
            elevation: 0,
            onPointerMove: pointer.onPointerMove,
            sx: {
              mt: 0.5,
              minWidth: 220,
              maxWidth: 'calc(100vw - 32px)',
              border: 1,
              borderColor: 'divider',
              // MUI paints a row under a still pointer; until the pointer moves with intent, it paints none.
              ...(pointer.reached ? {} : { '& .MuiMenuItem-root:hover:not(.Mui-focusVisible)': { backgroundColor: 'transparent' } }),
            },
          },
        }}
      >
        {(name || email) && (
          <ListSubheader component="div" sx={{ position: 'static', lineHeight: 1.4, pt: 0.5, pb: 1, bgcolor: 'transparent' }}>
            <Typography variant="body2" color="textSecondary">
              Signed in as
            </Typography>
            {name && (
              <Typography variant="body2" color="textPrimary" sx={{ overflowWrap: 'anywhere' }}>
                {name}
              </Typography>
            )}
            {email && (
              <Typography variant="body2" color={name ? 'textSecondary' : 'textPrimary'} sx={{ overflowWrap: 'anywhere' }}>
                {email}
              </Typography>
            )}
          </ListSubheader>
        )}
        {(name || email) && <Divider />}
        {items.map((item) =>
          'href' in item ? (
            <MenuItem key={item.label} component="a" href={item.href} onClick={follow(item.href)}>
              {item.label}
            </MenuItem>
          ) : (
            <MenuItem
              key={item.label}
              onClick={() => {
                close();
                item.onSelect();
              }}
            >
              {item.label}
            </MenuItem>
          ),
        )}
        {items.length > 0 && <Divider />}
        <MenuItem
          onClick={() => {
            close();
            if (beforeSignOut) void askThenSignOut(beforeSignOut, signOut);
            else signOut();
          }}
        >
          Sign out
        </MenuItem>
      </Menu>
    </>
  );
}
