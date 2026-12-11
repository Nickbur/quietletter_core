import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ readFile: vi.fn() }));
vi.mock('node:fs/promises', () => ({ readFile: h.readFile }));

import { vendorFile } from './vendor.js';

/**
 * A vendored file is read from node_modules once and then served from memory; a read that fails
 * (disk hiccup, missing package) is not cached, so the next request tries again instead of
 * breaking every release page until the server restarts.
 */

beforeEach(() => {
    h.readFile.mockReset();
});

describe('vendorFile cache', () => {
    it('reads each file once and serves it from memory afterwards', async () => {
        h.readFile.mockResolvedValue(Buffer.from('/* wrappers */'));
        const first = vendorFile('libsodium-wrappers.js')?.bytes;
        expect(vendorFile('libsodium-wrappers.js')?.bytes).toBe(first);
        expect((await first)?.toString()).toBe('/* wrappers */');
        expect(h.readFile).toHaveBeenCalledOnce();
        expect(String(h.readFile.mock.calls[0]?.[0])).toMatch(/libsodium-wrappers-sumo/);
    });

    it('retries a failed read on the next request', async () => {
        h.readFile.mockRejectedValueOnce(new Error('EIO')).mockResolvedValueOnce(Buffer.from('/* core */'));
        await expect(vendorFile('libsodium-sumo.js')?.bytes).rejects.toThrow('EIO');
        const retried = await vendorFile('libsodium-sumo.js')?.bytes;
        expect(retried?.toString()).toBe('/* core */');
        expect(h.readFile).toHaveBeenCalledTimes(2);
    });

    it('serves nothing for a name outside the allowlist, without touching the disk', () => {
        expect(vendorFile('hasOwnProperty')).toBeNull();
        expect(vendorFile('libsodium-sumo.js.map')).toBeNull();
        expect(h.readFile).not.toHaveBeenCalled();
    });
});
