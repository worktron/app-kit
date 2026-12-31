// The types of clock-waits.js, which is plain JavaScript because Playwright's test runner and oxlint load nothing written in
// TypeScript from inside node_modules, where an app has the kit.

/** `clock`: only the clock can end it, refused in any file. `holds`: it waits for a fact and never lets anything else run, refused in test code. */
export type ClockWaitKind = 'clock' | 'holds';
export interface ClockWait {
  line: number;
  kind: ClockWaitKind;
  code: string;
}

/** What a refused loop is told to be instead. */
export const WRITE_INSTEAD: Record<ClockWaitKind, string>;

/** Every wait for the clock in one file's text. `test` says the file is test code; `line` is the text's first line, 1. */
export function clockWaits(text: string, test: boolean, line?: number): ClockWait[];

/**
 * One message per wait in a file, naming its line and what to write instead. `path` is from the project's root, and says
 * whether the file is test code: a name Bun runs, `.e2e`, `.pw`, `-harness` or `fixtures`, or a place under `e2e/`,
 * `test/` or `tests/`. So does an import of `bun:test` or `@playwright/test`.
 */
export function clockWaitProblems(path: string, text: string): { line: number; message: string }[];

/** `all`: every file, test code told by its name or place. `as tests`: every file, all of it test code. `tests only`: test code alone. */
export type Reads = 'all' | 'as tests' | 'tests only';

/**
 * One message per wait in the JavaScript and TypeScript under `dir` (`root` when not given), by path from `root`, leaving
 * out node_modules, dist, target, test-results, playwright-report and folders whose name starts with a dot.
 */
export function clockWaitsUnder(root: string, dir?: string, reads?: Reads): Promise<string[]>;
