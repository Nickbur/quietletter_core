import { Writable } from 'node:stream';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

// The real release routes run below; only the database lookup behind the JSON bundle is replaced, so it can fail.
vi.mock('../service.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../service.js')>()),
    getReleaseBundle: vi.fn(),
}));

import { publicApiRoutes, publicPageRoutes } from '../routes.js';
import { getReleaseBundle } from '../service.js';
import {
    LOG_HOOKS,
    LOG_SERIALIZERS,
    REDACTED,
    errorLog,
    isSecretQueryKey,
    redactDbValues,
    redactLogArgs,
    redactSecretsInText,
    redactUrl,
    redactUrlsInText,
    requestLog,
} from './logRedaction.js';

/**
 * A recipient's release link is its own credential: its token never reaches a log line — not the request log, not an
 * error that quotes the URL, not a failed database lookup that quotes the value it was given. Query values that carry
 * a secret and long key-like path segments are redacted too; the rest of a URL and a query's SQL text stay readable.
 */

/** A release token as the server mints it: 32 random bytes, base64url. */
const TOKEN = 'Zq3x-T0k3n_aBcDeFgHiJkLmNoPqRsTuVwXyZ012345';
const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('redactUrl — secret paths', () => {
    it.each([
        [`/release/${TOKEN}`, `/release/${REDACTED}`],
        [`/v1/release/${TOKEN}`, `/v1/release/${REDACTED}`],
        // Short and odd tokens too: the path itself marks the segment as the secret.
        ['/release/short', `/release/${REDACTED}`],
        ['/v1/release/rel-token?x=1', `/v1/release/${REDACTED}?x=1`],
    ])('%s', (url, expected) => {
        expect(redactUrl(url)).toBe(expected);
    });

    it('redacts a long key-like segment anywhere, but never an id', () => {
        const key = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7';
        expect(redactUrl(`/v1/other/${key}/x`)).toBe(`/v1/other/${REDACTED}/x`);
        expect(redactUrl(`/v1/switches/${UUID}/actions/${UUID}/payload`)).toBe(
            `/v1/switches/${UUID}/actions/${UUID}/payload`,
        );
        // Letters only, or digits only, is a name or a number — not a key.
        expect(redactUrl(`/v1/x/${'a'.repeat(40)}`)).toBe(`/v1/x/${'a'.repeat(40)}`);
        expect(redactUrl(`/v1/x/${'1'.repeat(40)}`)).toBe(`/v1/x/${'1'.repeat(40)}`);
    });

    it('keeps ordinary URLs whole — the public page, the vendored scripts, the owner API', () => {
        for (const url of [
            '/health',
            '/v1/health',
            '/release/',
            '/p/my-statement-2026',
            '/vendor/libsodium-sumo.js',
            `/v1/switches/${UUID}/checkin`,
            '/v1/switches/export',
        ]) {
            expect(redactUrl(url)).toBe(url);
        }
    });
});

describe('redactUrl — secret query values', () => {
    it.each([
        ['/x?token=abc&lang=en', `/x?token=${REDACTED}&lang=en`],
        ['/callback?code=abc&state=s&scope=email', `/callback?code=${REDACTED}&state=${REDACTED}&scope=email`],
        ['/file?exp=1767225600&sig=abc', `/file?exp=1767225600&sig=${REDACTED}`],
        [
            'https://s3.example.com/b/o?X-Amz-Credential=AK&X-Amz-Signature=ff&X-Amz-Security-Token=tt&X-Amz-Expires=60',
            `https://s3.example.com/b/o?X-Amz-Credential=${REDACTED}&X-Amz-Signature=${REDACTED}&X-Amz-Security-Token=${REDACTED}&X-Amz-Expires=60`,
        ],
        [
            '/x?api_key=1&apiKey=2&key=3&password=4',
            `/x?api_key=${REDACTED}&apiKey=${REDACTED}&key=${REDACTED}&password=${REDACTED}`,
        ],
    ])('%s', (url, expected) => {
        expect(redactUrl(url)).toBe(expected);
    });

    it('matches keys case-insensitively and percent-decoded, and leaves empty values and bare flags', () => {
        expect(redactUrl('/x?TOKEN=a&%74oken=b')).toBe(`/x?TOKEN=${REDACTED}&%74oken=${REDACTED}`);
        expect(redactUrl('/x?token=&flag&limit=5')).toBe('/x?token=&flag&limit=5');
        expect(isSecretQueryKey('refresh_token')).toBe(true);
        expect(isSecretQueryKey('%E0%A4%A')).toBe(false);
        expect(isSecretQueryKey('cursor')).toBe(false);
    });

    it('drops a fragment’s content, and combines path and query redaction', () => {
        expect(redactUrl(`/release/${TOKEN}?lang=en#k=secret`)).toBe(`/release/${REDACTED}?lang=en#${REDACTED}`);
        expect(redactUrl('/x#')).toBe('/x#');
    });
});

describe('redactUrlsInText', () => {
    it('redacts every URL a text quotes — absolute or a path — and nothing else', () => {
        const text =
            `Reply was already sent, did you forget to "return reply" in "/v1/release/${TOKEN}" (GET)? ` +
            `then https://core.example.com/release/${TOKEN} failed at /app/dist/server.js:10:5`;
        expect(redactUrlsInText(text)).toBe(
            `Reply was already sent, did you forget to "return reply" in "/v1/release/${REDACTED}" (GET)? ` +
                `then https://core.example.com/release/${REDACTED} failed at /app/dist/server.js:10:5`,
        );
        expect(redactUrlsInText('no url here')).toBe('no url here');
    });
});

describe('requestLog', () => {
    it('logs Fastify’s request fields with the URL redacted', () => {
        expect(
            requestLog({
                method: 'GET',
                url: `/release/${TOKEN}?x=1`,
                headers: { 'accept-version': '2' },
                host: 'core.example.com',
                ip: '203.0.113.9',
                socket: { remotePort: 51234 },
            }),
        ).toEqual({
            method: 'GET',
            url: `/release/${REDACTED}?x=1`,
            version: '2',
            host: 'core.example.com',
            remoteAddress: '203.0.113.9',
            remotePort: 51234,
        });
    });

    it('copes with a request missing the optional parts', () => {
        expect(requestLog({ method: 'GET', headers: { 'accept-version': ['1', '2'] }, socket: null })).toEqual({
            method: 'GET',
            url: undefined,
            version: undefined,
            host: undefined,
            remoteAddress: undefined,
            remotePort: undefined,
        });
    });
});

describe('errorLog', () => {
    it('keeps type, message, stack, plain fields and causes — every text redacted, objects left out', () => {
        const cause = Object.assign(new Error(`GET /v1/release/${TOKEN}`), { code: 'E_CAUSE' });
        const err = Object.assign(new TypeError(`GET /release/${TOKEN} failed`, { cause }), {
            statusCode: 500,
            retryable: false,
            detail: null,
            url: `/v1/release/${TOKEN}`,
            config: { headers: { authorization: 'Bearer x' } },
        });
        const out = errorLog(err);
        expect(out.type).toBe('TypeError');
        expect(out.message).toBe(`GET /release/${REDACTED} failed`);
        expect(out.stack).toContain(`TypeError: GET /release/${REDACTED} failed`);
        expect(out.stack).not.toContain(TOKEN);
        expect(out).toMatchObject({
            statusCode: 500,
            retryable: false,
            detail: null,
            url: `/v1/release/${REDACTED}`,
            cause: { type: 'Error', message: `GET /v1/release/${REDACTED}`, code: 'E_CAUSE' },
        });
        expect(out).not.toHaveProperty('config');
    });

    it('never lets an own field overwrite the redacted type / message / stack, and reads an enumerable cause once', () => {
        const err = Object.assign(new Error('boom'), {
            type: `/release/${TOKEN}`,
            cause: new Error(`/release/${TOKEN}`),
        });
        err.stack = undefined;
        const out = errorLog(err);
        expect(out).toMatchObject({ type: 'Error', message: 'boom', stack: '' });
        expect(out.cause).toMatchObject({ message: `/release/${REDACTED}` });
        expect(JSON.stringify(out)).not.toContain(TOKEN);
    });

    it('spells out an AggregateError’s errors and bounds the depth', () => {
        const agg = new AggregateError([new Error(`/release/${TOKEN}`)], 'all failed');
        expect(errorLog(agg).aggregateErrors).toEqual([expect.objectContaining({ message: `/release/${REDACTED}` })]);
        let deep: Error = new Error('bottom');
        for (let i = 0; i < 6; i++) deep = new Error(`level ${i}`, { cause: deep });
        let node: Record<string, unknown> | undefined = errorLog(deep);
        let depth = 0;
        while (node?.cause) {
            node = node.cause as Record<string, unknown>;
            depth += 1;
        }
        expect(depth).toBe(3);
    });

    it('takes a non-error as text', () => {
        expect(errorLog(`GET /release/${TOKEN}`)).toEqual({
            type: 'string',
            message: `GET /release/${REDACTED}`,
            stack: '',
        });
        const nameless = new Error('x');
        Object.defineProperty(nameless, 'constructor', { value: undefined });
        expect(errorLog(nameless).type).toBe('Error');
    });
});

describe('redactLogArgs', () => {
    const err = new Error(`GET /v1/release/${TOKEN} failed`);
    const message = `GET /v1/release/${REDACTED} failed`;

    it('redacts message texts and gives an error logged without a message its redacted one', () => {
        expect(redactLogArgs([`GET /release/${TOKEN}`])).toEqual([`GET /release/${REDACTED}`]);
        expect(redactLogArgs([err])).toEqual([err, message]);
        expect(redactLogArgs([{ err }])).toEqual([{ err }, message]);
        expect(redactLogArgs([err, 'job %s failed', 'x'])).toEqual([err, 'job %s failed', 'x']);
    });

    it('leaves an object with its own message, or without an error, as it is', () => {
        expect(redactLogArgs([{ err, msg: 'own' }])).toEqual([{ err, msg: 'own' }]);
        expect(redactLogArgs([{ sweep: { fired: 1 } }])).toEqual([{ sweep: { fired: 1 } }]);
        expect(redactLogArgs([null])).toEqual([null]);
    });
});

const LOOKUP_SQL =
    'select "token", "switch_id", "recipient_id", "expires_at", "created_at" from "quietletter_release_tokens" ' +
    'where "quietletter_release_tokens"."token" = $1 limit $2';

/** A failed query by a raw release token, the way Drizzle and node-postgres report it. */
function failedLookup(): DrizzleQueryError {
    const pg = Object.assign(
        new Error('duplicate key value violates unique constraint "quietletter_release_tokens_pkey"'),
        {
            severity: 'ERROR',
            code: '23505',
            detail: `Key (token)=(${TOKEN}) already exists.`,
            table: 'quietletter_release_tokens',
            constraint: 'quietletter_release_tokens_pkey',
        },
    );
    return new DrizzleQueryError(LOOKUP_SQL, [TOKEN, 1], pg);
}

describe('redactDbValues — a failed query keeps its SQL, never its values', () => {
    it('redacts Drizzle’s params tail, in a message and in a stack (up to the first frame)', () => {
        const err = failedLookup();
        expect(redactDbValues(err.message)).toBe(`Failed query: ${LOOKUP_SQL}\nparams: ${REDACTED}`);
        const stack = redactDbValues(err.stack ?? '');
        expect(stack).not.toContain(TOKEN);
        expect(stack).toMatch(new RegExp(`params: \\[redacted\\]\\n\\s+at `));
    });

    it.each([
        [`Key (token)=(${TOKEN}) already exists.`, `Key (token)=(${REDACTED}) already exists.`],
        [
            `Key (switch_id)=(${UUID}) is not present in table "quietletter_switches".`,
            `Key (switch_id)=(${REDACTED}) is not present in table "quietletter_switches".`,
        ],
        [
            'Key (id)=(a, b)) is still referenced from table "x".',
            `Key (id)=(${REDACTED}) is still referenced from table "x".`,
        ],
        [
            'Key (switch_id, slug)=(s1, k_SECRET) conflicts with existing key (switch_id, slug)=(s1, k_OTHER).',
            `Key (switch_id, slug)=(${REDACTED}) conflicts with existing key (switch_id, slug)=(s1, k_OTHER).`,
        ],
        [`Failing row contains (${TOKEN}, null, null).`, `Failing row contains (${REDACTED}).`],
        [`invalid input syntax for type uuid: "${TOKEN}"`, `invalid input syntax for type uuid: "${REDACTED}"`],
        ['invalid input value for enum state: "x_SECRET"', `invalid input value for enum state: "${REDACTED}"`],
        ['relation "quietletter_switches" does not exist', 'relation "quietletter_switches" does not exist'],
    ])('%s', (text, expected) => {
        expect(redactDbValues(text)).toBe(expected);
    });

    it('redactSecretsInText applies both the URL and the database rules', () => {
        expect(redactSecretsInText(`GET /v1/release/${TOKEN} failed: Failed query: select 1\nparams: ${TOKEN}`)).toBe(
            `GET /v1/release/${REDACTED} failed: Failed query: select 1\nparams: ${REDACTED}`,
        );
    });

    it('errorLog keeps the SQL, the table and the constraint, never a bound value', () => {
        const out = errorLog(failedLookup());
        expect(out.type).toBe('DrizzleQueryError');
        expect(out.query).toBe(LOOKUP_SQL);
        expect(out).not.toHaveProperty('params', [TOKEN, 1]);
        expect(out.cause).toMatchObject({
            code: '23505',
            detail: `Key (token)=(${REDACTED}) already exists.`,
            table: 'quietletter_release_tokens',
            constraint: 'quietletter_release_tokens_pkey',
        });
        expect(JSON.stringify(out)).not.toContain(TOKEN);
        // A driver that keeps its values as text: replaced whole.
        const textual = Object.assign(new Error('boom'), { params: TOKEN, parameters: 'x', detail: null });
        expect(errorLog(textual)).toMatchObject({ params: REDACTED, parameters: REDACTED, detail: null });
    });

    it('redactLogArgs gives a failed query logged on its own a message without its values', () => {
        const [, msg] = redactLogArgs([failedLookup()]);
        expect(msg).toContain('Failed query: select "token"');
        expect(msg).not.toContain(TOKEN);
        expect(redactLogArgs([`lookup failed: params: ${TOKEN}`])).toEqual([`lookup failed: params: ${REDACTED}`]);
    });
});

describe('the server logger (LOG_SERIALIZERS + LOG_HOOKS)', () => {
    /** A Fastify app logging into memory with the server's serializers, the real public routes mounted. */
    async function loggingApp() {
        const lines: Record<string, unknown>[] = [];
        const stream = new Writable({
            write(chunk: Buffer, _enc, done) {
                for (const line of chunk.toString().split('\n').filter(Boolean)) lines.push(JSON.parse(line));
                done();
            },
        });
        const app = Fastify({ logger: { level: 'info', stream, serializers: LOG_SERIALIZERS, hooks: LOG_HOOKS } });
        await app.register(publicPageRoutes);
        await app.register(publicApiRoutes, { prefix: '/v1' });
        // A failure that quotes a whole release link (a mail error, say).
        app.get('/t/mail', async () => {
            throw new Error(`boom at https://core.example.com/release/${TOKEN}`);
        });
        await app.ready();
        return { app, lines };
    }

    it('never writes a release token — not for the page, not for the bundle, not in an error quoting the URL', async () => {
        vi.mocked(getReleaseBundle).mockResolvedValueOnce(null);
        const { app, lines } = await loggingApp();
        const page = await app.inject({ method: 'GET', url: `/release/${TOKEN}` });
        expect(page.statusCode).toBe(200);
        const bundle = await app.inject({ method: 'GET', url: `/v1/release/${TOKEN}` });
        expect(bundle.statusCode).toBe(404);
        await app.inject({ method: 'GET', url: '/t/mail' });
        await app.close();
        expect(JSON.stringify(lines)).not.toContain(TOKEN);
        const urls = lines.map((l) => (l.req as { url?: string } | undefined)?.url).filter(Boolean);
        expect(urls).toEqual(expect.arrayContaining([`/release/${REDACTED}`, `/v1/release/${REDACTED}`]));
        const errored = lines.find((l) => l.err);
        const quoted = `boom at https://core.example.com/release/${REDACTED}`;
        expect((errored?.err as { message?: string }).message).toBe(quoted);
        expect(errored?.msg).toBe(quoted);
    });

    it('never writes the token of a release lookup the database fails, while keeping its SQL', async () => {
        vi.mocked(getReleaseBundle).mockRejectedValueOnce(failedLookup());
        const { app, lines } = await loggingApp();
        const res = await app.inject({ method: 'GET', url: `/v1/release/${TOKEN}` });
        expect(res.statusCode).toBe(500);
        await app.close();
        expect(JSON.stringify(lines)).not.toContain(TOKEN);
        const errored = lines.find((l) => l.err);
        expect(errored?.err).toMatchObject({ type: 'DrizzleQueryError', query: LOOKUP_SQL });
        expect(errored?.msg).toBe(`Failed query: ${LOOKUP_SQL}\nparams: ${REDACTED}`);
    });

    it('redacts the message pino takes from an error logged on its own (the error handler, the sweep loop)', async () => {
        const { app, lines } = await loggingApp();
        app.log.error(new Error(`GET /release/${TOKEN}`));
        app.log.error({ err: new Error(`/v1/release/${TOKEN}`) });
        await app.close();
        expect(JSON.stringify(lines)).not.toContain(TOKEN);
        expect(lines.map((l) => l.msg)).toEqual(
            expect.arrayContaining([`GET /release/${REDACTED}`, `/v1/release/${REDACTED}`]),
        );
    });
});
