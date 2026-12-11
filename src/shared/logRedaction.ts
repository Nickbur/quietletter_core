import type { IncomingHttpHeaders } from 'node:http';

/**
 * Secrets that travel in URLs never reach a log line. A recipient's release link is its own credential: whoever holds
 * `/release/:token` (the page) or `/v1/release/:token` (its JSON bundle) can open the release, so the token never
 * lands in a request log or in an error message quoted by one. Query values that carry a secret by name or by the
 * usual OAuth / signed-URL conventions (`token`, `code`, `state`, `sig`, `password`) and long key-like path segments
 * are redacted the same way. Those values become `[redacted]`; the route, ids, paging and filters stay readable.
 * A failed query's bound values (Drizzle's `params: ...`, the key or row Postgres quotes) are
 * redacted too, its SQL text kept ({@link redactDbValues}): a release token is looked up as it is, so a failed lookup
 * would otherwise quote it.
 *
 * Used by the Fastify logger: the request and error serializers and the message hook (`loggerOptions()`, `app.ts`).
 */

export const REDACTED = '[redacted]';

/** Paths whose segment after the prefix is a bearer secret (matched at the start of the path). */
const SECRET_PATHS: readonly RegExp[] = [
    // A recipient's release link: the HTML page and the JSON bundle it fetches.
    /^(\/(?:v1\/)?release\/)[^/?#]+/,
];

/** Query parameters whose values are secrets: secret-sounding names... */
const SECRET_QUERY_KEY = /token|secret|passw(?:or)?d|signature|credential|api[-_]?key|device[-_]?key|private[-_]?key/i;
/** ...and short names that carry one by OAuth / signed-URL convention. */
const SECRET_QUERY_NAMES = new Set([
    'code',
    'state',
    'sig',
    'ticket',
    'unlock',
    'key',
    'otp',
    'nonce',
    'auth',
    'session',
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A path segment that is a long run of letters and digits (a key, a token, a hash); a UUID is an id, not one. */
const LONG_TOKEN = /^[A-Za-z0-9_-]{32,}$/;

function decoded(value: string): string {
    try {
        return decodeURIComponent(value.replace(/\+/g, ' '));
    } catch {
        return value;
    }
}

/** Is a query parameter's value a secret? */
export function isSecretQueryKey(rawKey: string): boolean {
    const key = decoded(rawKey).trim();
    return SECRET_QUERY_KEY.test(key) || SECRET_QUERY_NAMES.has(key.toLowerCase());
}

function redactSegment(segment: string): string {
    if (LONG_TOKEN.test(segment) && !UUID.test(segment) && /\d/.test(segment) && /[A-Za-z]/.test(segment)) {
        return REDACTED;
    }
    return segment;
}

function redactPath(path: string): string {
    let out = path;
    for (const pattern of SECRET_PATHS) out = out.replace(pattern, `$1${REDACTED}`);
    return out.split('/').map(redactSegment).join('/');
}

function redactQuery(query: string): string {
    return query
        .split('&')
        .map((pair) => {
            const eq = pair.indexOf('=');
            if (eq < 0) return pair;
            const key = pair.slice(0, eq);
            return isSecretQueryKey(key) && eq < pair.length - 1 ? `${key}=${REDACTED}` : pair;
        })
        .join('&');
}

/**
 * A URL with its secrets redacted: a request URL (path + query, as Fastify logs it) or a full one. Secret path
 * segments and secret query values become `[redacted]`; a fragment goes whole (servers never receive one, but a URL
 * quoted in a text may carry a key there).
 */
export function redactUrl(url: string): string {
    const origin = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i.exec(url)?.[0] ?? '';
    const rest = url.slice(origin.length);
    const hash = rest.indexOf('#');
    const beforeHash = hash < 0 ? rest : rest.slice(0, hash);
    const fragment = hash < 0 ? '' : rest.length > hash + 1 ? `#${REDACTED}` : '#';
    const q = beforeHash.indexOf('?');
    const path = q < 0 ? beforeHash : beforeHash.slice(0, q);
    const query = q < 0 ? null : beforeHash.slice(q + 1);
    return `${origin}${redactPath(path)}${query === null ? '' : `?${redactQuery(query)}`}${fragment}`;
}

/** A URL (absolute, or a path from its first `/`) inside free text: an error message, a stack. */
const URL_IN_TEXT = /(?:\b[a-z][a-z0-9+.-]*:\/\/[^\s/?#"'`<>()]*)?\/[^\s"'`<>()]*/gi;

/** A text with every URL in it redacted ({@link redactUrl}). */
export function redactUrlsInText(text: string): string {
    return text.replace(URL_IN_TEXT, (url) => redactUrl(url));
}

/**
 * Where a failed query's error quotes the values it was given, a raw secret among them (a release token is compared
 * as it is, not by hash). The SQL text, the table, the column and the constraint stay: they are what a fault is found
 * by.
 */
const DB_VALUES: ReadonlyArray<{ pattern: RegExp; replace: string }> = [
    // Drizzle: `Failed query: <sql>\nparams: <values>`, the rest of the message (in a stack, up to its first frame).
    { pattern: /(\bparams: )[\s\S]*?(?=\n\s+at |$)/g, replace: `$1${REDACTED}` },
    // Postgres `detail`: `Key (email)=(...) already exists.`, `... is not present in table ...`, `... is still
    // referenced ...`.
    {
        pattern:
            /(\bKey \([^)]*\)=\()[\s\S]*?(?=\) (?:already exists|is not present|is still referenced|conflicts with))/g,
        replace: `$1${REDACTED}`,
    },
    // Postgres `detail` of a NOT NULL / CHECK violation: `Failing row contains (...).`
    { pattern: /(\bFailing row contains \()[\s\S]*?(?=\)\.?(?:\n|$))/g, replace: `$1${REDACTED}` },
    // Postgres message: `invalid input syntax for type uuid: "..."`, `invalid input value for enum ...: "..."`.
    { pattern: /(\binvalid input (?:syntax|value) for [^:\n]+: ")[^"\n]*(?=")/g, replace: `$1${REDACTED}` },
];

/** A text with a failed query's bound values redacted (see {@link DB_VALUES}); its SQL text stays. */
export function redactDbValues(text: string): string {
    let out = text;
    for (const { pattern, replace } of DB_VALUES) out = out.replace(pattern, replace);
    return out;
}

/** Every text a log line carries: secrets in its URLs and a failed query's values redacted. */
export function redactSecretsInText(text: string): string {
    return redactDbValues(redactUrlsInText(text));
}

/** Error fields that are a query's bound values whatever they hold (pg's `parameters`, a driver's `params`). */
const VALUE_FIELDS = new Set(['params', 'parameters']);

/** What the request serializer reads: Fastify passes its request (`ip`, `host`); the types name the raw one. */
interface LoggedRequest {
    method?: string;
    url?: string;
    headers?: IncomingHttpHeaders;
    host?: string;
    ip?: string;
    socket?: { remotePort?: number } | null;
}

/** The request serializer: Fastify's own fields, with the URL redacted. */
export function requestLog(req: LoggedRequest) {
    const version = req.headers?.['accept-version'];
    return {
        method: req.method,
        url: req.url === undefined ? undefined : redactUrl(req.url),
        version: typeof version === 'string' ? version : undefined,
        host: req.host,
        remoteAddress: req.ip,
        remotePort: req.socket?.remotePort,
    };
}

export interface LoggedError {
    type: string;
    message: string;
    stack: string;
    [key: string]: unknown;
}

/**
 * The error serializer: type, message, stack, its own plain fields (a code, a status, pg's `detail` / `constraint`) and
 * its causes. Every text has its URL secrets and query values redacted ({@link redactSecretsInText}), a query's
 * `params` replaced whole. Fields holding objects stay out: they may carry what no log should (a request config, a
 * body).
 */
export function errorLog(err: unknown, depth = 0): LoggedError {
    if (!(err instanceof Error)) {
        return { type: typeof err, message: redactSecretsInText(String(err)), stack: '' };
    }
    const out: LoggedError = {
        type: err.constructor?.name || err.name,
        message: redactSecretsInText(err.message),
        stack: redactSecretsInText(err.stack ?? ''),
    };
    for (const [key, value] of Object.entries(err)) {
        if (key in out || key === 'cause') continue;
        if (VALUE_FIELDS.has(key) && value !== undefined && value !== null) out[key] = REDACTED;
        else if (typeof value === 'string') out[key] = redactSecretsInText(value);
        else if (typeof value === 'number' || typeof value === 'boolean' || value === null) out[key] = value;
    }
    if (depth < 3 && err.cause !== undefined) out.cause = errorLog(err.cause, depth + 1);
    if (depth < 3 && err instanceof AggregateError) out.aggregateErrors = err.errors.map((e) => errorLog(e, depth + 1));
    return out;
}

/** The server logger's serializers (`app.ts`): Fastify's defaults, with secrets in URLs redacted. */
export const LOG_SERIALIZERS = {
    req: (req: LoggedRequest) => requestLog(req),
    err: (err: unknown) => errorLog(err),
};

/** The error a log call names without a message of its own: pino would print its raw `message` as the line's `msg`. */
function unmessagedError(args: readonly unknown[]): Error | null {
    if (args.length > 1 && typeof args[1] === 'string') return null;
    const [first] = args;
    if (first instanceof Error) return first;
    if (first && typeof first === 'object') {
        const { err, msg } = first as { err?: unknown; msg?: unknown };
        if (err instanceof Error && msg === undefined) return err;
    }
    return null;
}

/**
 * A log call's arguments with secrets redacted ({@link redactSecretsInText}): its message texts, and the message pino
 * takes from an error logged without one (`log.error(err)`, `log.error({ err })`), which serializers never see.
 */
export function redactLogArgs(args: readonly unknown[]): unknown[] {
    const out = args.map((a) => (typeof a === 'string' ? redactSecretsInText(a) : a));
    const err = unmessagedError(out);
    if (err) out.splice(1, 0, redactSecretsInText(err.message));
    return out;
}

/** The server logger's hooks (`app.ts`): every log call goes through {@link redactLogArgs}. */
export const LOG_HOOKS = {
    logMethod(this: unknown, args: unknown[], method: (...a: unknown[]) => void): void {
        method.apply(this, redactLogArgs(args));
    },
};
