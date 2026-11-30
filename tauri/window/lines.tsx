import { Button } from '@mui/material';
import type { Theme } from '@mui/material/styles';
import { useEffect } from 'react';
import { isAppWindow } from '../../web/installed-app';
import { newBuildMessage, PinnedLine, usePlacedLineDraws } from '../../web/lines';
import { newBuildHeld, unsavedInput, useNewBuild } from '../../web/new-build';
import { appUpdated, dismissAppUpdated, restartLink, updateAsks, updateLink, useAppUpdate, useAppUpdated, useNewerBuildInstalled } from './index';
import { MAY_RESTART, type MAY_RESTART_ANSWERS } from './names';

/**
 * Which update the app has, in the order the line offers them: an update from the app's releases installing, which
 * comes first because the install puts the newer app on disk before it restarts, and the window, coming forward in
 * between, would otherwise say a newer build is installed; a newer build of the app installed over the running one;
 * an update from the releases that failed or was found (`available`, the window's own name); a newer deploy of the
 * site; and last, that the app updated since the copy before it (`updated`), until the person puts that away. A release
 * or a restart loads the newest page too, so it hides a deploy.
 */
export type Update = 'installing' | 'restart' | 'failed' | 'available' | 'deploy' | 'updated';

/**
 * Whether the Mac app may restart now into an update it installed by itself, as the window asks the page before it
 * does: not while the app holds back the loads the kit starts by itself (`holdNewBuild`, or `reloadsItself` false for
 * a view that keeps something only in memory, "held"), nor while the page holds something the person entered
 * (`unsavedInput`, "entered"), the same rule the page's own reload while hidden follows. `useUpdate` installs it,
 * with its own `reloadsItself`, where the window finds it.
 */
export function mayRestart({ reloadsItself = true }: { reloadsItself?: boolean } = {}): (typeof MAY_RESTART_ANSWERS)[number] {
  if (newBuildHeld() || !reloadsItself) return 'held';
  if (unsavedInput()) return 'entered';
  return 'yes';
}

/**
 * Which update the app has, or null when it has none. Outside the Mac window only a newer deploy is ever found.
 * `reloadsItself` is `useNewBuild`'s option of that name, which holds only while a deploy is the one update, and
 * false also keeps the Mac app from restarting by itself into a release it installed (`mayRestart`).
 */
export function useUpdate({ reloadsItself = true }: { reloadsItself?: boolean } = {}): Update | null {
  const release = useAppUpdate();
  const restart = useNewerBuildInstalled();
  // A deploy reloads the page by itself only while it is the one update: the line offers the release or the restart
  // otherwise, which loads the newest page anyway.
  const deploy = useNewBuild({ reloadsItself: reloadsItself && !release && !restart });
  const updated = useAppUpdated();
  // The window asks the page before it restarts into an update it installed by itself; a page without the answer is
  // never restarted by itself.
  useEffect(() => {
    const page = window as unknown as Record<string, unknown>;
    page[MAY_RESTART] = () => mayRestart({ reloadsItself });
  }, [reloadsItself]);
  if (release === 'installing') return 'installing';
  if (restart) return 'restart';
  if (release) return release;
  if (deploy) return 'deploy';
  return updated ? 'updated' : null;
}

/**
 * What the update line says for `update`, and its button, if any. In an app (`inApp`) every update that can be taken
 * is "<App> has an update." with Update; in a browser tab, where only a deploy is found, the page has changed, with
 * Reload.
 */
export function updateMessage(appName: string, update: Update, inApp: boolean): { message: string; action: string | null } {
  switch (update) {
    case 'installing':
      return { message: `Updating ${appName}. It restarts once the new version is in place.`, action: null };
    case 'failed':
      return { message: `${appName} could not update.`, action: 'Try again' };
    case 'restart':
    case 'available':
      return { message: `${appName} has an update.`, action: 'Update' };
    case 'deploy':
      return newBuildMessage(appName, inApp);
    case 'updated':
      return { message: `${appName} updated to ${appUpdated() ?? 'its newest version'}.`, action: 'OK' };
  }
}

/**
 * Whether `update` restarts the app once it is taken, or is restarting it already: a release found, installing or
 * failed, or a newer build installed. A newer deploy of the site does not, nor does the note that the app updated. The
 * update line draws these as a band with a filled button, since each is a step waiting on the person and comes rarely,
 * and a deploy, which comes often, or the note, which asks nothing, as the quiet line. An app that draws its own line
 * asks this for the same look.
 */
export function restartsTheApp(update: Update): boolean {
  return update !== 'deploy' && update !== 'updated';
}

/**
 * The line for an update that restarts the app: the quiet line's shape on a band across the window, a faint tint of the
 * theme's primary color with a hairline of it along its top edge, and its words at full strength. The tint lies over the
 * page's own background, so rows scrolling under the pinned band never show through it. The color is read through the
 * theme's CSS variables when it has them, as the kit's own looks do, so the band follows the light or dark scheme the
 * filled button follows.
 */
const band = (theme: Theme) => {
  const colors = (theme.vars ?? theme).palette;
  const tint = theme.alpha(colors.primary.main, 0.16);
  return {
    color: 'text.primary',
    pt: 0.75,
    paddingBottom: 'calc(6px + env(safe-area-inset-bottom, 0px))',
    bgcolor: colors.background.default,
    backgroundImage: `linear-gradient(${tint}, ${tint})`,
    borderTop: `1px solid ${theme.alpha(colors.primary.main, 0.45)}`,
  };
};

/**
 * Takes `update`: a deploy opens `updateLink(scheme)` in a window whose Update asks the releases first (`updateAsks`),
 * which installs a release they name and otherwise reloads the page, and elsewhere reloads the page; a release found or
 * failed opens `updateLink(scheme)`, which installs it and restarts the app into it; a newer build installed opens
 * `restartLink(scheme)`; the note that the app updated is put away. Either restart loads the newest page too.
 */
export function takeUpdate(update: Update, scheme: string): void {
  if (update === 'deploy') {
    if (updateAsks()) window.location.href = updateLink(scheme);
    else window.location.reload();
  } else if (update === 'updated') dismissAppUpdated();
  else if (update === 'available' || update === 'failed') window.location.href = updateLink(scheme);
  else if (update === 'restart') window.location.href = restartLink(scheme);
}

/**
 * The app's one update line, for an app on the Mac window, in place of `NewBuildLine`: "<App> has an update." with
 * Update for a newer deploy, a release found, a newer build installed or any of them at once, Update doing what that
 * needs (`takeUpdate`); while a release installs, a line saying so; if it failed, Try again. In a browser tab, where
 * only a deploy is found, it is `NewBuildLine`'s "<App> has changed since this page loaded." with Reload. It is pinned
 * along the bottom of the window, in view at any scroll and on every screen. An update that restarts the app
 * (`restartsTheApp`) is drawn as a band in a tint of the theme's primary color with Update filled, so the step is found
 * without looking for it; a deploy alone is the quiet line, as it comes often. After the app restarts into a newer
 * version, by Update or by itself, the quiet line says "<App> updated to <version>." with OK, until OK or the app's next
 * launch. The Mac app installs a release by itself only while no window is on screen, and restarts into it only when
 * `mayRestart` says nothing would be lost; a deploy alone reloads by itself as `useNewBuild` says, unless
 * `reloadsItself` is false. `scheme` is the app's own link scheme, the one `Site::scheme` names.
 *
 * The sign-in gate draws this line itself (its `updateLine`), so an app places it only where it has no gate; inside one
 * it draws nothing. An app that draws its own lines uses `useUpdate`, `updateMessage`, `takeUpdate` and
 * `restartsTheApp` instead.
 */
export function UpdateLine({ appName, scheme, reloadsItself = true }: { appName: string; scheme: string; reloadsItself?: boolean }) {
  return usePlacedLineDraws() ? <DrawnUpdateLine appName={appName} scheme={scheme} reloadsItself={reloadsItself} /> : null;
}

/**
 * The update line as drawn, by the gate or by a placed `UpdateLine`. With no `scheme`, as an app with no Mac window
 * passes to the gate, an update that restarts the app has no way to be taken from the page, so the line says so in its
 * words alone and the console names the setting to fix; a deploy still offers Update, which only reloads the page.
 */
export function DrawnUpdateLine({ appName, scheme, reloadsItself }: { appName: string; scheme: string | null; reloadsItself: boolean }) {
  const update = useUpdate({ reloadsItself });
  const stranded = update !== null && update !== 'deploy' && update !== 'updated' && scheme === null;
  useEffect(() => {
    if (stranded) console.error(`[app-kit] the Mac window offers an update (${update}), but the sign-in gate's updateLine has no scheme, so the update line has no Update button. Give updateLine the app's link scheme.`);
  }, [stranded, update]);
  if (!update) return null;
  const { message, action } = updateMessage(appName, update, isAppWindow());
  const strong = restartsTheApp(update);
  return (
    <PinnedLine sx={strong ? band : undefined}>
      {message}
      {action && scheme !== null ? (
        <Button size="small" variant={strong ? 'contained' : 'text'} disableElevation={strong} onClick={() => takeUpdate(update, scheme)}>
          {action}
        </Button>
      ) : action && (update === 'deploy' || update === 'updated') ? (
        <Button size="small" onClick={() => (update === 'deploy' ? window.location.reload() : dismissAppUpdated())}>
          {action}
        </Button>
      ) : null}
    </PinnedLine>
  );
}
