import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

/**
 * The browser files the public pages load, served by the instance itself (`/vendor/:file`) instead of a CDN: the
 * release page keeps working when a third-party host is down or blocked, and no outside party can swap the code
 * that handles a recipient's passphrase. libsodium is pinned to the Quietletter app's version (its `crypto.ts`
 * makes the envelope). `libsodium-sumo.js` must load first because the wrappers' UMD build reads its `libsodium`
 * global.
 */

const requireFrom = createRequire(import.meta.url);

interface VendorSource {
    /** The module specifier of the file in node_modules. */
    source: string;
    type: string;
}

const SCRIPT_TYPE = 'text/javascript; charset=utf-8';

/** A Map, so that a name such as `constructor` finds nothing. */
const VENDOR_FILES = new Map<string, VendorSource>([
    ['libsodium-sumo.js', { source: 'libsodium-sumo', type: SCRIPT_TYPE }],
    ['libsodium-wrappers.js', { source: 'libsodium-wrappers-sumo', type: SCRIPT_TYPE }],
]);

const cache = new Map<string, Promise<Buffer>>();

/** A vendored file's media type and bytes (read once, then cached), or null for any other name. */
export function vendorFile(name: string): { type: string; bytes: Promise<Buffer> } | null {
    const file = VENDOR_FILES.get(name);
    if (!file) return null;
    let bytes = cache.get(name);
    if (!bytes) {
        bytes = readFile(requireFrom.resolve(file.source));
        bytes.catch(() => cache.delete(name)); // a failed read is retried on the next request
        cache.set(name, bytes);
    }
    return { type: file.type, bytes };
}
