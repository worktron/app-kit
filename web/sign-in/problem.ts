import { useSyncExternalStore } from 'react';

/** What the sign-in gate says when it cannot go on, and what the person can do. The last action is the filled one. */
export interface SignInProblem {
  message: string;
  /** `run` settles once it is known whether it helped; until then no button takes another press. */
  actions: { label: string; run: () => Promise<void> }[];
}

/*
 * The problem the gate's line says now, kept outside the gate since every update line stands in the same place and gives
 * way to it: the gate's own, and one an app draws itself from `useUpdate` or `useNewBuild`, inside the gate or not. All
 * read it here, so they change over in one draw.
 */
let problem: SignInProblem | null = null;
const listeners = new Set<() => void>();

export function setSignInProblem(next: SignInProblem | null): void {
  problem = next;
  for (const listener of listeners) listener();
}

/** The sign-in gate's problem while its line says it, or null. */
export function useSignInProblem(): SignInProblem | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => problem,
    () => null,
  );
}
