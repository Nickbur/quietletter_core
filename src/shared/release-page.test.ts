import { describe, expect, it } from 'vitest';
import { pageHeaders, pageNonce, renderNotFoundPage, renderPublicPage, renderReleasePage } from './html.js';
import { vendorScript } from './vendor.js';

/**
 * The recipient release page decrypts in the browser with libsodium served by this
 * instance — never a CDN — and loads the core library before the wrappers (their UMD
 * build reads its `libsodium` global; the other order leaves `sodium` undefined).
 */

/** A fixed nonce for the renderers; the handlers mint a fresh one per response (`pageNonce`). */
const NONCE = 'dGVzdC1ub25jZS0xMjM0NQ==';

describe('vendored libsodium', () => {
    it('serves the core library and the wrappers as browser scripts', async () => {
        const core = (await vendorScript('libsodium-sumo.js'))?.toString('utf8') ?? '';
        const wrappers = (await vendorScript('libsodium-wrappers.js'))?.toString('utf8') ?? '';
        expect(core).toContain('A.libsodium=');
        expect(wrappers).toContain('e.libsodium');
        expect(wrappers).toContain('crypto_aead_xchacha20poly1305_ietf_decrypt');
    });

    it('serves nothing else', () => {
        expect(vendorScript('../../package.json')).toBeNull();
        expect(vendorScript('constructor')).toBeNull();
        expect(vendorScript('sodium.js')).toBeNull();
    });
});

describe('release page', () => {
    it('loads libsodium from this instance, core library first', () => {
        const html = renderReleasePage('token-0123456789abcdef', NONCE);
        expect(html).not.toMatch(/https?:\/\/[^"']*(jsdelivr|unpkg|cdnjs)/);
        const core = html.indexOf('<script src="/vendor/libsodium-sumo.js">');
        const wrappers = html.indexOf('<script src="/vendor/libsodium-wrappers.js">');
        expect(core).toBeGreaterThan(-1);
        expect(wrappers).toBeGreaterThan(core);
    });

    it('unwraps the content key with the same AEAD the app wraps it with', () => {
        const html = renderReleasePage('token-0123456789abcdef', NONCE);
        expect(html).not.toContain('secretbox');
        expect(html).toContain('crypto_aead_xchacha20poly1305_ietf_decrypt(null, wrapped.slice(npub)');
    });
});

describe('times on the pages', () => {
    it('renders the publish time in UTC for crawlers and switches it to the reader’s local time', () => {
        const html = renderPublicPage(
            {
                title: 'A statement',
                content: 'Hello.',
                publishedAt: new Date('2026-08-05T06:00:00.000Z'),
            },
            NONCE,
        );
        expect(html).toContain('<time datetime="2026-08-05T06:00:00.000Z">August 5, 2026 at 6:00 AM UTC</time>');
        expect(html).toMatch(/toLocaleString\('en-US', \{[^}]*timeZoneName: 'short' \}\)/);
        expect(html).not.toContain('GMT</time>');
    });

    it('shows the release time in the reader’s local time, naming the zone', () => {
        const html = renderReleasePage('token-0123456789abcdef', NONCE);
        expect(html).not.toContain('toUTCString');
        expect(html).toContain("'Released ' + new Date(bundle.firedAt).toLocaleString('en-US', LOCAL_TIME)");
        expect(html).toMatch(/var LOCAL_TIME = \{[^}]*timeZoneName: 'short' \};/);
    });
});

describe('footer links', () => {
    const links = {
        docs: 'https://docs.example.com/guide',
        privacy: 'https://example.com/privacy?a=1&b=2',
        terms: 'https://example.com/terms',
    };

    it('links every public page to the guide and the legal documents', () => {
        const pages = [
            renderReleasePage('token-0123456789abcdef', NONCE, links),
            renderPublicPage({ title: 'A statement', content: 'Hello.', publishedAt: new Date() }, NONCE, links),
            renderNotFoundPage('Nothing here.', NONCE, links),
        ];
        for (const html of pages) {
            expect(html).toContain('<a href="https://docs.example.com/guide">Docs</a>');
            expect(html).toContain('<a href="https://example.com/privacy?a=1&amp;b=2">Privacy</a>');
            expect(html).toContain('<a href="https://example.com/terms">Terms</a>');
        }
    });

    it('renders no footer without links', () => {
        expect(renderNotFoundPage('Nothing here.', NONCE)).not.toContain('class="foot"');
    });
});

describe('the Content-Security-Policy of the public pages', () => {
    const policy = (nonce: string) =>
        new Map(
            pageHeaders(nonce)
                ['content-security-policy'].split('; ')
                .map((d) => d.split(' '))
                .map(([name = '', ...sources]) => [name, sources]),
        );

    it('runs only this instance’s scripts and the page’s own inline code, by nonce', () => {
        const csp = policy(NONCE);
        expect(csp.get('default-src')).toEqual(["'none'"]);
        // libsodium compiles WebAssembly; nothing may eval() or run inline without the nonce.
        expect(csp.get('script-src')).toEqual(["'self'", `'nonce-${NONCE}'`, "'wasm-unsafe-eval'"]);
        expect(csp.get('style-src')).toEqual([`'nonce-${NONCE}'`]);
        expect(csp.get('connect-src')).toEqual(["'self'"]);
        for (const name of ['object-src', 'base-uri', 'form-action', 'frame-ancestors']) {
            expect(csp.get(name)).toEqual(["'none'"]);
        }
    });

    it('keeps release links (secrets in the URL) out of any Referer, and the page out of frames', () => {
        const headers = pageHeaders(NONCE);
        expect(headers['referrer-policy']).toBe('no-referrer');
        expect(headers['x-frame-options']).toBe('DENY');
        expect(headers['x-content-type-options']).toBe('nosniff');
    });

    it('gives every inline <script> and <style> of every page the nonce, and loads scripts only from here', () => {
        const pages = [
            renderReleasePage('token-0123456789abcdef', NONCE),
            renderPublicPage({ title: 'A statement', content: 'Hello.', publishedAt: new Date() }, NONCE),
            renderNotFoundPage('Nothing here.', NONCE),
        ];
        for (const html of pages) {
            const inline = [...html.matchAll(/<(script|style)(?![^>]*\ssrc=)([^>]*)>/g)];
            expect(inline.length).toBeGreaterThan(0);
            for (const [, , attrs] of inline) expect(attrs).toBe(` nonce="${NONCE}"`);
            for (const [, src] of html.matchAll(/<script src="([^"]+)"/g)) expect(src).toMatch(/^\/vendor\//);
        }
    });

    it('uses no inline style or event-handler attribute — the policy allows neither, in the HTML or in what the script writes', () => {
        const pages = [
            renderReleasePage('token-0123456789abcdef', NONCE),
            renderPublicPage({ title: 'A statement', content: 'Hello.', publishedAt: new Date() }, NONCE),
            renderNotFoundPage('Nothing here.', NONCE),
        ];
        for (const html of pages) {
            expect(html).not.toMatch(/\sstyle\s*=/i);
            expect(html).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
        }
    });

    it('mints a fresh, unguessable nonce for every response', () => {
        const a = pageNonce();
        expect(Buffer.from(a, 'base64')).toHaveLength(16);
        expect(pageNonce()).not.toBe(a);
    });
});
