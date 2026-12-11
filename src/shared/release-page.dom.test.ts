// @vitest-environment happy-dom
// The server compiles without the DOM types; this test is the one place that drives a page.
/// <reference lib="dom" />
import { createRequire } from 'node:module';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderReleasePage } from './html.js';

/**
 * The release page's script as a recipient's browser runs it: the real inline script over the real markup, with the
 * real libsodium. Only the bundle request is faked. Payloads are sealed exactly as the Quietletter app seals them
 * (its `services/quietletter/crypto.ts`).
 */

interface Sodium {
    ready: Promise<void>;
    crypto_pwhash(
        length: number,
        passphrase: string,
        salt: Uint8Array,
        ops: number,
        mem: number,
        alg: number,
    ): Uint8Array;
    crypto_aead_xchacha20poly1305_ietf_encrypt(
        message: Uint8Array | string,
        additional: null,
        secretNonce: null,
        nonce: Uint8Array,
        key: Uint8Array,
    ): Uint8Array;
    randombytes_buf(length: number): Uint8Array;
    crypto_pwhash_OPSLIMIT_INTERACTIVE: number;
    crypto_pwhash_MEMLIMIT_INTERACTIVE: number;
    crypto_pwhash_ALG_ARGON2ID13: number;
}

const sodium = createRequire(import.meta.url)('libsodium-wrappers-sumo') as Sodium;
const PASSPHRASE = 'correct horse battery';
const TOKEN = 'token-0123456789abcdef';

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

function seal(plaintext: string, algo = 'xchacha20poly1305-argon2id-v1') {
    const salt = sodium.randombytes_buf(16);
    const kek = sodium.crypto_pwhash(
        32,
        PASSPHRASE,
        salt,
        sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
        sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
        sodium.crypto_pwhash_ALG_ARGON2ID13,
    );
    const key = sodium.randombytes_buf(32);
    const wrapNonce = sodium.randombytes_buf(24);
    const nonce = sodium.randombytes_buf(24);
    const wrapped = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(key, null, null, wrapNonce, kek);
    return {
        mode: 'zk',
        ciphertext: b64(sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, null, null, nonce, key)),
        wrappedKey: b64(Buffer.concat([wrapNonce, wrapped])),
        salt: b64(salt),
        nonce: b64(nonce),
        algo,
    };
}

function bundle(actions: unknown[], over: Record<string, unknown> = {}) {
    return {
        switchTitle: 'For my family',
        recipientName: 'Anna',
        firedAt: '2026-08-05T06:00:00.000Z',
        actions,
        ...over,
    };
}

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<(url: string) => Promise<Response>>();

/** Puts the page's markup into the document and runs its inline script, as a browser would. */
function openPage(): void {
    const html = renderReleasePage(TOKEN, 'n0nce');
    document.body.innerHTML = /<main>([\s\S]*)<\/main>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '');
    const script = /<script nonce="n0nce">([\s\S]*?)<\/script>/.exec(html)![1]!;
    new Function(script)();
}

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const texts = (selector: string) => [...document.querySelectorAll(selector)].map((el) => el.textContent);

beforeAll(async () => {
    await sodium.ready;
});

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('sodium', sodium);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('loading the release', () => {
    it('shows the placeholder only when the answer takes longer than 300 ms', () => {
        vi.useFakeTimers();
        fetchMock.mockReturnValue(new Promise(() => {}));
        openPage();
        vi.advanceTimersByTime(299);
        expect($('#skeleton')!.hidden).toBe(true);
        vi.advanceTimersByTime(1);
        expect($('#skeleton')!.hidden).toBe(false);
    });

    it('asks for its own token and lists what was left, as text and never as markup', async () => {
        fetchMock.mockResolvedValue(
            answer(
                bundle([
                    {
                        id: 'a',
                        type: 'message',
                        config: { mode: 'readable', subject: 'To Anna' },
                        payload: { mode: 'readable', readableContent: '<img src=x>I love you.' },
                    },
                    { id: 'b', type: 'private_page', config: { mode: 'zk' }, payload: null },
                ]),
            ),
        );
        openPage();
        await vi.waitFor(() => expect($('.panel .item')).not.toBeNull());

        expect(fetchMock).toHaveBeenCalledWith(`/v1/release/${TOKEN}`);
        expect($('#title')!.textContent).toBe('For my family');
        expect(texts('#meta span')[0]).toBe('For Anna');
        expect(texts('#meta span')[1]).toMatch(/^Released August 5, 2026 at /);
        expect(texts('.item h2')).toEqual(['To Anna', 'Private page']);
        expect($('.plain')!.textContent).toBe('<img src=x>I love you.');
        expect(document.querySelector('img')).toBeNull();
        expect($('.item:nth-child(2)')!.textContent).toContain('No content was stored for this item.');
        expect($('#skeleton')).toBeNull();
    });

    it('says so when nothing was left, keeping the default heading without a switch title', async () => {
        fetchMock.mockResolvedValue(answer({ actions: [] }));
        openPage();
        await vi.waitFor(() => expect($('#root')!.textContent).toBe('No items were left in this release.'));
        expect($('#title')!.textContent).toBe('Something was left for you');
        expect(texts('#meta span')).toEqual([]);
    });

    it('explains a link that opens nothing, with no retry to offer', async () => {
        fetchMock.mockResolvedValue(answer({ code: 'not_found' }, 404));
        openPage();
        await vi.waitFor(() => expect($('#title')!.textContent).toBe("This link doesn't open anything"));
        expect($('#root')!.textContent).toContain('Open it again from the email you received.');
        expect($('button')).toBeNull();
    });

    it.each([
        ['the network fails', () => Promise.reject(new TypeError('offline'))],
        ['the server answers 429', () => Promise.resolve(answer({ code: 'rate_limited' }, 429))],
    ])('offers a retry when %s, and loads on the second try', async (_case, failure) => {
        fetchMock.mockImplementationOnce(failure).mockResolvedValue(answer(bundle([])));
        openPage();
        await vi.waitFor(() => expect($('#title')!.textContent).toBe("Couldn't load this page"));
        expect($('#root p')!.textContent).toBe('Check your connection and try again.');
        $<HTMLButtonElement>('button')!.click();
        await vi.waitFor(() => expect($('#root')!.textContent).toBe('No items were left in this release.'));
        expect($('#title')!.textContent).toBe('For my family');
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });
});

describe('decrypting an item', () => {
    async function openLocked(action: Record<string, unknown>) {
        fetchMock.mockResolvedValue(answer(bundle([{ id: 'a1', config: { mode: 'zk' }, ...action }])));
        openPage();
        await vi.waitFor(() => expect($('input')).not.toBeNull());
        const input = $<HTMLInputElement>('input')!;
        const button = $<HTMLButtonElement>('button')!;
        const tryWith = (passphrase: string) => {
            input.value = passphrase;
            button.click();
        };
        return { input, button, tryWith };
    }

    it('asks for the passphrase, labelled, before doing any work', async () => {
        const { input, button, tryWith } = await openLocked({ type: 'secret', payload: seal('x') });
        expect($<HTMLLabelElement>('label')!.htmlFor).toBe(input.id);
        expect(button.textContent).toBe('Decrypt secret');
        tryWith('');
        expect($('.err')!.textContent).toBe('Enter the passphrase first.');
        expect(button.disabled).toBe(false);
    });

    it('rejects a wrong passphrase in plain words, keeps what was typed and accepts the right one', async () => {
        const { input, button, tryWith } = await openLocked({ type: 'secret', payload: seal('PIN 4821') });
        tryWith('wrong passphrase');
        expect(button.disabled).toBe(true);
        expect(button.textContent).toBe('Decrypting...');
        await vi.waitFor(() => expect($('.err')!.textContent).toBe('Wrong passphrase. Check it and try again.'));
        expect(input.value).toBe('wrong passphrase');
        expect(button.disabled).toBe(false);
        expect(button.textContent).toBe('Decrypt secret');

        tryWith(PASSPHRASE);
        await vi.waitFor(() => expect($('.plain.code')!.textContent).toBe('PIN 4821'));
        expect($('.err')).toBeNull();
    });

    it('decrypts on Enter, once however often it is pressed, and shows a message in the page font', async () => {
        const { input } = await openLocked({ type: 'message', payload: seal('Look in the blue box.') });
        input.value = PASSPHRASE;
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        await vi.waitFor(() => expect($('.plain')).not.toBeNull());
        expect(texts('.plain')).toEqual(['Look in the blue box.']);
        expect($('.plain.code')).toBeNull();
    });

    it('offers a file as a download under its own name, quotes and all', async () => {
        const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:will');
        const filename = 'my "last" will.pdf';
        const { tryWith } = await openLocked({
            type: 'file',
            config: { mode: 'zk', filename, mimeType: 'application/pdf' },
            payload: seal('%PDF'),
        });
        tryWith(PASSPHRASE);
        await vi.waitFor(() => expect($('a.dl')).not.toBeNull());
        const link = $<HTMLAnchorElement>('a.dl')!;
        expect(link.download).toBe(filename);
        expect(link.textContent).toBe(`Download ${filename}`);
        expect(link.getAttribute('href')).toBe('blob:will');
        expect((createUrl.mock.calls[0]![0] as Blob).type).toBe('application/pdf');
        expect($('.item p.muted')!.textContent).toBe(filename);
    });

    it('names an envelope this page cannot open instead of blaming the passphrase', async () => {
        const { tryWith } = await openLocked({ type: 'secret', payload: seal('x', 'future-v2') });
        tryWith(PASSPHRASE);
        await vi.waitFor(() => expect($('.err')!.textContent).toContain("can't decrypt the future-v2 format"));
    });

    it('reports damaged content as such, not as a wrong passphrase', async () => {
        const payload = { ...seal('x'), ciphertext: b64(new Uint8Array(32)) };
        const { tryWith } = await openLocked({ type: 'secret', payload });
        tryWith(PASSPHRASE);
        await vi.waitFor(() =>
            expect($('.err')!.textContent).toBe("Couldn't decrypt this item. Reload the page and try again."),
        );
    });
});
