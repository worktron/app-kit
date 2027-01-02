/*
 * What a server's log says of an error (app-kit/server/error-for-log). An error from the database repeats the values its
 * query was given, in Drizzle's message and in the database's own sentence, and those are what people typed, so none of
 * its words are printed: the line has the database's code, the query without its values and where it happened. It goes by
 * an error's shape, since an app may have no Drizzle, and imports nothing, so a worker with no web server takes it too.
 */

/**
 * An error as a server's log prints it: its stack and, after `caused by: `, that of each of its causes, or, for one that a
 * database query caused, however deep in its causes, `a database query failed (<code>, <constraint or column>)`, the
 * query without its values and the stack's lines. What an error wrapped around the database's says is left out too, since
 * such an error often quotes the one it wraps.
 */
export function errorForLog(error: unknown): string {
  const query = failedQuery(error);
  if (query !== undefined) return query;
  const chain = chainOf(error);
  if (chain.length === 0) return String(error);
  const said = chain.map((each) => each.stack ?? each.message);
  // A cause can be anything. Text is a reason someone wrote; any other object may hold what a person typed.
  const last = chain.at(-1)!.cause;
  if (typeof last === 'string' && last) said.push(last);
  return said.join('\ncaused by: ');
}

/**
 * What errorForLog says of an error a database query caused, or undefined for any other, for a line that prints its
 * other errors in a form of its own: `console.error('no ticket:', failedQuery(error) ?? error)`.
 */
export function failedQuery(error: unknown): string | undefined {
  const chain = chainOf(error);
  // Both drivers' server errors say how severe they are, which nothing else here does.
  const refusals = chain.filter((each) => textIn(each, 'severity'));
  const queries = chain.filter((each) => textIn(each, 'query') !== undefined && ('params' in each || 'parameters' in each));
  if (refusals.length === 0 && queries.length === 0) return undefined;

  // The innermost code, so one an app put on its own error never hides the database's.
  const code = firstText([...chain].reverse(), 'code');
  // PGlite's names, then postgres.js's. Only text: Bun puts a number of its own under `column` on every error.
  const broke = firstText(refusals, 'constraint', 'constraint_name') ?? firstText(refusals, 'column', 'column_name');
  const query = firstText([...queries, ...refusals], 'query');
  const kind = [code ?? `no code, ${chain.at(-1)!.constructor.name}`, broke].filter(Boolean).join(', ');
  // Only a server that read the whole query proves its quotes pair up.
  const pairsUp = refusals.length > 0 && code !== SYNTAX_ERROR;
  return [
    `a database query failed (${kind})`,
    ...(query === undefined ? [] : [withoutValues(query, pairsUp)]),
    // With no code, where the cause was thrown is all there is to say what went wrong.
    ...(code === undefined ? chain.flatMap(framesOf) : framesOf(chain[0]!)),
  ].join('\n');
}

/** An error and its causes, the outermost first: at most 10, and each once, since causes can go round in a circle. */
function chainOf(error: unknown): Error[] {
  const chain: Error[] = [];
  for (let each = error; each instanceof Error && chain.length < 10 && !chain.includes(each); each = each.cause) chain.push(each);
  return chain;
}

/** Postgres's code for a query it could not read, as when a value put into its text has an apostrophe. */
const SYNTAX_ERROR = '42601';

/** A name in double quotes, kept as it is, or what can hold a value: a comment, a quoted text or a number that is not a `$1`. */
const NAME_OR_VALUE = /("(?:[^"]|"")*")|--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|(?<![\w$])\d[\w.]*/g;

/**
 * A query's text with every value written into it as `…`; the `$1` of one passed beside it stays. Where its quotes
 * may not pair up, or it has a backslash or a `$$` text, whose ends this does not look for, all from the first quote on goes.
 */
function withoutValues(query: string, pairsUp: boolean): string {
  const quote = pairsUp && !/\\|\$\w*\$/.test(query) ? -1 : query.search(/'|\$\w*\$/);
  const read = quote === -1 ? query : query.slice(0, quote);
  return read.replace(NAME_OR_VALUE, (_, name?: string) => name ?? '…') + (quote === -1 ? '' : '…');
}

/** An error's field when it is text with something in it. */
function textIn(error: Error, field: string): string | undefined {
  const value: unknown = Reflect.get(error, field);
  return typeof value === 'string' && value ? value : undefined;
}

/** The first of the fields any of the errors has, looking through every error for one field before the next. */
function firstText(errors: Error[], ...fields: string[]): string | undefined {
  for (const field of fields) {
    for (const error of errors) {
      const text = textIn(error, field);
      if (text) return text;
    }
  }
  return undefined;
}

/** The lines of an error's stack that say where it happened, and none of its message, which can have lines like them. */
function framesOf({ stack = '', message }: Error): string[] {
  const start = stack.indexOf(message);
  if (start === -1) return [];
  return stack.slice(start + message.length).split('\n').filter((line) => /^\s+at /.test(line));
}
