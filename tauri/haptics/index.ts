/*
 * The iPhone's vibrations, for a Tauri app's iPhone build with Tauri's own haptics plugin (README says what a shell
 * adds): a light tick, an error buzz, and a tick once per crossing of a line. A web page on an iPhone cannot vibrate
 * by itself, so anywhere but an iPhone app nothing is asked and nothing is logged.
 */
import { invoke } from '@tauri-apps/api/core';
import { isIphoneApp } from '../../web/installed-app';

export interface HapticsOptions {
  /** Takes each line in place of the console, for an app that keeps its own log. */
  log?: (line: string) => void;
}

/** A shell without the plugin or its permission refuses every request, so one line per page says so. */
let refusalLogged = false;

/**
 * The command is invoked directly: the plugin's own wrapper resolves a refusal instead of rejecting, so one would go
 * unseen. A success says iOS was asked, not that the phone vibrated.
 */
async function ask(name: 'tick' | 'buzz', what: string, command: string, args: Record<string, string>, log?: (line: string) => void): Promise<void> {
  if (!isIphoneApp()) return;
  (log ?? console.log)(`[haptics] ${name}: ${what}`);
  try {
    await invoke(command, args);
  } catch (err) {
    if (refusalLogged) return;
    refusalLogged = true;
    (log ?? console.warn)(`[haptics] the phone did not ${name}: ${String(err)}`);
  }
}

/** One light tick. `what` names what it is for, in the log. Settles once the shell has answered, and never rejects for a refusal. */
export function tick(what: string, options: HapticsOptions = {}): Promise<void> {
  return ask('tick', what, 'plugin:haptics|impact_feedback', { style: 'light' }, options.log);
}

/** iOS's own error vibration, which feels unlike the tick. `what` and the promise are as `tick`'s. */
export function errorBuzz(what: string, options: HapticsOptions = {}): Promise<void> {
  return ask('buzz', what, 'plugin:haptics|notification_feedback', { type: 'error' }, options.log);
}

/** For tests: the next refusal is logged again. */
export function forgetRefusal(): void {
  refusalLogged = false;
}

/** How far back under its line a drag must drop before it ticks again, so a thumb resting on the line ticks once. */
const REARM_PX = 12;

/** Ticks as a drag's travel reaches its line, once per crossing. `ticks` is what a crossing does, `tick` unless given. */
export function lineTick(ticks: (line: string) => void = (line) => void tick(line)) {
  let past = false;
  return {
    /** The drag has gone `travel` px, with its line at `at` px; `line` names the line, for the log. */
    update(travel: number, at: number, line: string): void {
      if (!past && travel >= at) {
        past = true;
        ticks(line);
      } else if (past && travel < at - REARM_PX) {
        past = false;
      }
    },
    /** A new touch: the next crossing ticks. */
    reset(): void {
      past = false;
    },
  };
}
