import { randomBytes } from 'node:crypto';

/**
 * Server-rendered HTML for the two public, unauthenticated surfaces:
 *   - the public page (`/p/:slug`): plaintext, indexable, no crypto.
 *   - the recipient release page (`/release/:token`): its script fetches the content-blind bundle and shows
 *     readable items at once. Zero-knowledge items are decrypted in the browser, so the server never sees the
 *     passphrase or the plaintext.
 *
 * The decryptor understands `algo = "xchacha20poly1305-argon2id-v1"`, the Quietletter app's envelope, also
 * described in the public operator guide:
 *   KEK        = crypto_pwhash(32, passphrase, salt, INTERACTIVE, INTERACTIVE, ARGON2ID13)
 *   contentKey = crypto_aead_xchacha20poly1305_ietf_decrypt(wrappedKey[24:], wrappedKey[:24], KEK)
 *   plaintext  = crypto_aead_xchacha20poly1305_ietf_decrypt(ciphertext, nonce, contentKey)
 * with salt, wrappedKey, nonce and ciphertext all base64. A client with a different envelope points its own UI at
 * the JSON endpoint instead; the server stays blind either way.
 */

export function escapeHtml(s: string): string {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * The colours and radii are the Quietletter app's tokens, so a recipient sees the same product as the sender. Like
 * the app, the pages use the system font throughout, so they download no font.
 */
const STYLE = `
    :root {
        color-scheme: light dark;
        --ql-bg: #EEF1EF;
        --ql-surface: #F8F9F7;
        --ql-surface-sunken: #E3E8E5;
        --ql-border: #D3DAD6;
        --ql-border-strong: #B7C2BD;
        --ql-text: #14262B;
        --ql-text-muted: #52636A;
        --ql-primary: #1C6B7A;
        --ql-on-primary: #F8F9F7;
        --ql-fired: #B3261E;
        --ql-radius-control: 6px;
        --ql-radius-panel: 10px;
    }
    @media (prefers-color-scheme: dark) {
        :root {
            --ql-bg: #0E1F24;
            --ql-surface: #152A30;
            --ql-surface-sunken: #0A181C;
            --ql-border: #24393F;
            --ql-border-strong: #3A535A;
            --ql-text: #E9EEEC;
            --ql-text-muted: #A2B3B6;
            --ql-primary: #6DBCCB;
            --ql-on-primary: #0E1F24;
            --ql-fired: #F07F76;
        }
    }
    body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; line-height: 1.6;
           max-width: 640px; margin: 0 auto; padding: 48px 20px 32px; color: var(--ql-text); background: var(--ql-bg); }
    h1, h2 { line-height: 1.3; overflow-wrap: anywhere; }
    h1 { font-size: 1.75rem; font-weight: 700; margin: 0 0 8px; }
    h2 { font-size: 1.125rem; font-weight: 600; margin: 0; }
    p { margin: 0 0 12px; }
    a { color: var(--ql-primary); overflow-wrap: anywhere; }
    .meta { margin: 0 0 24px; }
    .meta span { display: inline-block; margin-right: 20px; }
    .meta, .muted { color: var(--ql-text-muted); font-size: 0.875rem; }
    .content, .panel { background: var(--ql-surface); border: 1px solid var(--ql-border);
                       border-radius: var(--ql-radius-panel); }
    .content { padding: 20px; }
    .content, .plain { white-space: pre-wrap; overflow-wrap: anywhere; }
    .item, .skeleton { padding: 20px; }
    .item + .item { border-top: 1px solid var(--ql-border); }
    .item > :last-child, .item > div:last-child > :last-child { margin-bottom: 0; }
    .item h2 { margin-bottom: 4px; }
    .plain { margin-top: 12px; }
    .code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; padding: 12px;
            background: var(--ql-surface-sunken); border-radius: var(--ql-radius-control); }
    label { display: block; font-size: 0.875rem; margin-bottom: 4px; }
    .entry { display: flex; flex-wrap: wrap; gap: 8px; }
    input, button { font: inherit; padding: 10px 14px; border-radius: var(--ql-radius-control); }
    input { flex: 1 1 220px; min-width: 0; color: inherit; background: var(--ql-surface-sunken);
            border: 1px solid var(--ql-border-strong); }
    button { font-weight: 600; color: var(--ql-on-primary); background: var(--ql-primary);
             border: 1px solid var(--ql-primary); cursor: pointer; transition: opacity 140ms; }
    button:hover { opacity: 0.9; }
    button:disabled { opacity: 0.7; cursor: progress; }
    :focus-visible { outline: 2px solid var(--ql-primary); outline-offset: 2px; }
    .busy::before { content: ''; display: inline-block; width: 0.8em; height: 0.8em; margin-right: 8px;
                    border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%;
                    animation: spin 0.8s linear infinite; }
    @keyframes spin { to { rotate: 360deg; } }
    .err { color: var(--ql-fired); font-size: 0.875rem; margin: 12px 0 0; }
    .dl { display: inline-block; margin-top: 12px; }
    .skeleton span { display: block; width: 90%; height: 14px; margin: 10px 0; background: var(--ql-surface-sunken);
                     border-radius: var(--ql-radius-control); }
    .skeleton span:first-child { width: 40%; }
    .skeleton span:last-child { width: 70%; }
    .foot { display: flex; flex-wrap: wrap; gap: 4px 20px; margin-top: 48px; font-size: 0.875rem; }
    .foot a { color: var(--ql-text-muted); }
    /* On a phone the button wraps under the field: a full-width target instead of a stray small one. */
    @media (max-width: 480px) {
        .entry button { width: 100%; }
    }
    @media (prefers-reduced-motion: reduce) {
        button { transition: none; }
        .busy::before { animation: none; }
    }
`;

/** A fresh per-response nonce: the page's own inline <script> and <style> carry it, nothing injected can. */
export function pageNonce(): string {
    return randomBytes(16).toString('base64');
}

/**
 * The response headers of a public HTML page. Its Content-Security-Policy loads nothing by default, fonts included
 * (the pages use the system font); scripts are this instance's own files plus the page's inline script by `nonce`;
 * libsodium may compile its
 * WebAssembly ('wasm-unsafe-eval', never eval()); requests go to this instance only; no plugins, no <base>, no
 * forms, no framing. No `upgrade-insecure-requests`: a self-hosted instance may be reached over plain HTTP (a LAN,
 * a test box). Release links are secrets in the URL, so no Referer ever leaves the page.
 */
export function pageHeaders(nonce: string) {
    return {
        'content-security-policy': [
            "default-src 'none'",
            `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'`,
            `style-src 'nonce-${nonce}'`,
            "img-src 'self' data:",
            "connect-src 'self'",
            "object-src 'none'",
            "base-uri 'none'",
            "form-action 'none'",
            "frame-ancestors 'none'",
        ].join('; '),
        'cross-origin-opener-policy': 'same-origin',
        'permissions-policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
    };
}

/** Footer links on every public page: the user guide and the instance's legal documents. */
export interface PageLinks {
    docs: string;
    privacy: string;
    terms: string;
}

function footer(links?: PageLinks): string {
    if (!links) return '';
    return (
        `<footer class="foot"><a href="${escapeHtml(links.docs)}">Docs</a>` +
        `<a href="${escapeHtml(links.privacy)}">Privacy</a>` +
        `<a href="${escapeHtml(links.terms)}">Terms</a></footer>`
    );
}

function doc(title: string, body: string, opts: { index: boolean; nonce: string; links?: PageLinks }): string {
    const robots = opts.index ? '' : '<meta name="robots" content="noindex,nofollow">';
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#EEF1EF" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0E1F24" media="(prefers-color-scheme: dark)">
${robots}
<title>${escapeHtml(title)}</title>
<style nonce="${opts.nonce}">${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
${footer(opts.links)}
</body>
</html>`;
}

/**
 * `Intl` options for a time shown on a page, in the reader's own zone, naming it
 * ("August 5, 2026 at 9:00 AM GMT+3"). A JS object literal for the page scripts.
 */
const LOCAL_TIME_JS =
    "{ year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }";

/**
 * The public page a `public_page` action publishes (self-host only). The publish time is rendered in UTC for
 * crawlers and readers without JavaScript, then switched to the reader's own time by an inline script.
 */
export function renderPublicPage(
    page: { title: string; content: string; publishedAt: Date },
    nonce: string,
    links?: PageLinks,
): string {
    const iso = page.publishedAt.toISOString();
    const utc = `${new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(
        page.publishedAt,
    )} UTC`;
    const body =
        `<h1>${escapeHtml(page.title)}</h1>` +
        `<p class="meta">Published <time datetime="${iso}">${escapeHtml(utc)}</time> via Quietletter.</p>` +
        `<div class="content">${escapeHtml(page.content)}</div>` +
        `<script nonce="${nonce}">(function () {
    var el = document.querySelector('time[datetime]');
    var d = el && new Date(el.getAttribute('datetime'));
    if (d && !isNaN(d.getTime())) el.textContent = d.toLocaleString('en-US', ${LOCAL_TIME_JS});
})();</script>`;
    return doc(page.title, body, { index: true, nonce, links });
}

/** The 404 page of a public surface; `message` says what the reader can do. */
export function renderNotFoundPage(message: string, nonce: string, links?: PageLinks): string {
    return doc('Not found', `<h1>Not found</h1><p class="muted">${escapeHtml(message)}</p>`, {
        index: false,
        nonce,
        links,
    });
}

/** The recipient release page. Release links are private, so it is never indexed. */
export function renderReleasePage(token: string, nonce: string, links?: PageLinks): string {
    // A token such as "</script>" must not end the script element: JSON quotes it and every "<" is written as
    // its < escape, which the string literal still reads as "<".
    const jsToken = JSON.stringify(token).replace(/</g, '\\u003c');
    const body = `
<h1 id="title">Something was left for you</h1>
<p class="meta" id="meta"></p>
<div id="root"><div class="panel skeleton" id="skeleton" role="status" aria-label="Loading" hidden><span></span><span></span><span></span></div></div>
<noscript><p>This page needs JavaScript to show what was left for you. Turn it on and reload the page.</p></noscript>
<!-- Served by this instance (no CDN). The wrappers read the "libsodium" global, so the core library loads first. -->
<script src="/vendor/libsodium-sumo.js"></script>
<script src="/vendor/libsodium-wrappers.js"></script>
<script nonce="${nonce}">
(function () {
    var TOKEN = ${jsToken};
    var LOCAL_TIME = ${LOCAL_TIME_JS};
    var REF_ALGO = 'xchacha20poly1305-argon2id-v1';
    var KINDS = { message: 'Message', file: 'File', secret: 'Secret', private_page: 'Private page', public_page: 'Public page' };
    var root = document.getElementById('root');
    var skeleton = document.getElementById('skeleton');

    // Everything the server sends goes into the page as text, never as markup.
    function node(tag, className, text) {
        var el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    }

    // An error whose message is written for the recipient.
    function Problem(message) { this.message = message; }

    function b64(s) {
        var bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
        var out = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    async function decrypt(p, passphrase) {
        await sodium.ready;
        if (p.algo !== REF_ALGO) {
            throw new Problem("This page can't decrypt the " + (p.algo || 'unknown') + " format. Ask the person who runs this server to update it.");
        }
        var salt = b64(p.salt), wrapped = b64(p.wrappedKey), nonce = b64(p.nonce), ct = b64(p.ciphertext);
        var kek = sodium.crypto_pwhash(32, passphrase, salt,
            sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE, sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
            sodium.crypto_pwhash_ALG_ARGON2ID13);
        // The content key is wrapped with the same AEAD as the content: a 24-byte nonce prefix + the sealed key.
        var npub = sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
        var contentKey;
        try {
            contentKey = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, wrapped.slice(npub), null, wrapped.slice(0, npub), kek);
        } catch (e) {
            throw new Problem('Wrong passphrase. Check it and try again.');
        }
        return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ct, null, nonce, contentKey);
    }

    function renderLocked(a, kind) {
        var config = a.config || {};
        var box = node('div');
        var label = node('label', '', 'Passphrase');
        var row = node('div', 'entry');
        var input = node('input');
        var action = 'Decrypt ' + kind.toLowerCase();
        var button = node('button', '', action);
        var out = node('div');
        input.type = 'password';
        input.id = 'passphrase-' + a.id;
        input.autocomplete = 'off';
        label.htmlFor = input.id;
        button.type = 'button';
        out.setAttribute('aria-live', 'polite');

        async function submit() {
            if (button.disabled) return;
            out.textContent = '';
            if (!input.value) {
                out.appendChild(node('p', 'err', 'Enter the passphrase first.'));
                input.focus();
                return;
            }
            button.disabled = true;
            button.className = 'busy';
            button.textContent = 'Decrypting...';
            // Argon2id blocks the page for a moment: the busy button has to be painted first.
            await new Promise(function (resolve) { setTimeout(resolve, 50); });
            try {
                var bytes = await decrypt(a.payload, input.value);
                if (config.filename) {
                    var link = node('a', 'dl', 'Download ' + config.filename);
                    link.href = URL.createObjectURL(new Blob([bytes], { type: config.mimeType || 'application/octet-stream' }));
                    link.download = config.filename;
                    out.appendChild(link);
                } else {
                    out.appendChild(node('div', a.type === 'secret' ? 'plain code' : 'plain', sodium.to_string(bytes)));
                }
            } catch (e) {
                out.appendChild(node('p', 'err', e instanceof Problem ? e.message : "Couldn't decrypt this item. Reload the page and try again."));
            }
            button.disabled = false;
            button.className = '';
            button.textContent = action;
        }

        button.addEventListener('click', submit);
        input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
        row.appendChild(input);
        row.appendChild(button);
        box.appendChild(node('p', 'muted', 'Encrypted. Enter the passphrase the sender shared with you.'));
        box.appendChild(label);
        box.appendChild(row);
        box.appendChild(out);
        return box;
    }

    function renderAction(a) {
        var config = a.config || {};
        var kind = KINDS[a.type] || a.type;
        var section = node('section', 'item');
        section.appendChild(node('h2', '', config.subject || kind));
        var facts = [config.subject ? kind : '', config.filename].filter(Boolean);
        if (facts.length) section.appendChild(node('p', 'muted', facts.join(', ')));
        if (!a.payload) section.appendChild(node('p', 'muted', 'No content was stored for this item.'));
        else if (a.payload.mode === 'readable') section.appendChild(node('div', 'plain', a.payload.readableContent || ''));
        else section.appendChild(renderLocked(a, kind));
        return section;
    }

    function show(bundle) {
        var meta = document.getElementById('meta');
        if (bundle.switchTitle) document.getElementById('title').textContent = bundle.switchTitle;
        if (bundle.recipientName) meta.appendChild(node('span', '', 'For ' + bundle.recipientName));
        if (bundle.firedAt) meta.appendChild(node('span', '', 'Released ' + new Date(bundle.firedAt).toLocaleString('en-US', LOCAL_TIME)));
        var actions = bundle.actions || [];
        root.textContent = '';
        if (!actions.length) {
            root.appendChild(node('p', 'muted', 'No items were left in this release.'));
            return;
        }
        var panel = node('div', 'panel');
        actions.forEach(function (a) { panel.appendChild(renderAction(a)); });
        root.appendChild(panel);
    }

    // A failed load must not sit under a heading that promises content: the heading says what happened.
    function showProblem(heading, advice) {
        document.getElementById('title').textContent = heading;
        root.textContent = '';
        root.appendChild(node('p', '', advice));
    }

    function offerRetry() {
        var retry = node('button', '', 'Try again');
        retry.type = 'button';
        retry.addEventListener('click', load);
        showProblem("Couldn't load this page", 'Check your connection and try again.');
        root.appendChild(retry);
    }

    function load() {
        document.getElementById('title').textContent = 'Something was left for you';
        root.textContent = '';
        root.appendChild(skeleton);
        skeleton.hidden = true;
        // A quick answer paints no placeholder at all.
        var slow = setTimeout(function () { skeleton.hidden = false; }, 300);
        fetch('/v1/release/' + encodeURIComponent(TOKEN))
            .then(function (r) {
                if (r.status === 404) return null;
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.json();
            })
            .then(function (bundle) {
                clearTimeout(slow);
                if (bundle) return show(bundle);
                showProblem("This link doesn't open anything", 'It may be incomplete or expired, or nothing has been released yet. Open it again from the email you received.');
            })
            .catch(function () {
                clearTimeout(slow);
                offerRetry();
            });
    }

    load();
})();
</script>`;
    return doc('Something was left for you', body, { index: false, nonce, links });
}
