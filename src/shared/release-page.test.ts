import { describe, expect, it } from 'vitest';
import { pageHeaders, pageNonce, renderNotFoundPage, renderPublicPage, renderReleasePage } from './html.js';
import { vendorFile } from './vendor.js';

/**
 * The pages load everything from this instance, never a CDN: libsodium for decrypting (the core library before the
 * wrappers, whose UMD build reads its `libsodium` global; the other order leaves `sodium` undefined). Text uses the
 * system font. What the release script does in a browser is tested in release-page.dom.test.ts.
 */

/** A fixed nonce for the renderers; the handlers mint a fresh one per response (`pageNonce`). */
const NONCE = 'dGVzdC1ub25jZS0xMjM0NQ==';

const allPages = () => [
    renderReleasePage('token-0123456789abcdef', NONCE),
    renderPublicPage({ title: 'A statement', content: 'Hello.', publishedAt: new Date() }, NONCE),
    renderNotFoundPage('Nothing here.', NONCE),
];

describe('vendored libsodium', () => {
    it('serves the core library and the wrappers as browser scripts', async () => {
        const core = (await vendorFile('libsodium-sumo.js')?.bytes)?.toString('utf8') ?? '';
        const wrappers = (await vendorFile('libsodium-wrappers.js')?.bytes)?.toString('utf8') ?? '';
        expect(core).toContain('A.libsodium=');
        expect(wrappers).toContain('e.libsodium');
        expect(wrappers).toContain('crypto_aead_xchacha20poly1305_ietf_decrypt');
    });

    it('serves nothing else', () => {
        expect(vendorFile('../../package.json')).toBeNull();
        expect(vendorFile('constructor')).toBeNull();
        expect(vendorFile('sodium.js')).toBeNull();
    });
});

describe('type', () => {
    it('sets every page in the system font, with no web font to download', () => {
        for (const html of allPages()) {
            expect(html).toContain("font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif");
            expect(html).not.toContain('@font-face');
            expect(html).not.toMatch(/https?:\/\/fonts\./);
        }
    });
});

describe('page colours', () => {
    it("follows the reader's light or dark setting with the Quietletter palette", () => {
        for (const html of allPages()) {
            expect(html).toContain('--ql-bg: #EEF1EF;');
            expect(html).toContain('--ql-bg: #0E1F24;');
            expect(html).toContain('@media (prefers-color-scheme: dark)');
            expect(html).toContain('<meta name="theme-color" content="#EEF1EF" media="(prefers-color-scheme: light)">');
            expect(html).toContain('<meta name="theme-color" content="#0E1F24" media="(prefers-color-scheme: dark)">');
            expect(html).toContain('@media (prefers-reduced-motion: reduce)');
        }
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
    it("renders the publish time in UTC for crawlers and switches it to the reader's local time", () => {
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

    it("shows the release time in the reader's local time, naming the zone", () => {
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

    it("runs only this instance's scripts and the page's own inline code, by nonce", () => {
        const csp = policy(NONCE);
        expect(csp.get('default-src')).toEqual(["'none'"]);
        // libsodium compiles WebAssembly; nothing may eval() or run inline without the nonce.
        expect(csp.get('script-src')).toEqual(["'self'", `'nonce-${NONCE}'`, "'wasm-unsafe-eval'"]);
        expect(csp.get('style-src')).toEqual([`'nonce-${NONCE}'`]);
        // No font-src: the pages use the system font, so default-src 'none' blocks every font.
        expect(csp.has('font-src')).toBe(false);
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
        for (const html of allPages()) {
            const inline = [...html.matchAll(/<(script|style)(?![^>]*\ssrc=)([^>]*)>/g)];
            expect(inline.length).toBeGreaterThan(0);
            for (const [, , attrs] of inline) expect(attrs).toBe(` nonce="${NONCE}"`);
            for (const [, src] of html.matchAll(/<script src="([^"]+)"/g)) expect(src).toMatch(/^\/vendor\//);
        }
    });

    it('uses no inline style or event-handler attribute, in the HTML or in what the script writes', () => {
        for (const html of allPages()) {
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
