import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from './env.js';
import { ValidationError } from './shared/errors.js';
import {
    pageHeaders,
    pageNonce,
    renderNotFoundPage,
    renderPublicPage,
    renderReleasePage,
    type PageLinks,
} from './shared/html.js';
import { vendorFile } from './shared/vendor.js';
import { payloadAckDTO, switchDTO } from './serializers.js';
import { createSwitchSchema, parse, putPayloadSchema, regionalSchema } from './schemas.js';
import {
    applySwitchImport,
    checkinSwitch,
    deleteSwitch,
    disarmSwitch,
    exportSwitches,
    fillSwitchRegional,
    getPublicPage,
    getReleaseBundle,
    getSwitch,
    listSwitches,
    planSwitchImport,
    putPayload,
    upsertSwitch,
} from './service.js';
import { exportFileName } from './transfer.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Footer links on the public HTML pages. */
const PAGE_LINKS: PageLinks = { docs: env.DOCS_URL, privacy: env.PRIVACY_URL, terms: env.TERMS_URL };

function idParam(request: FastifyRequest<{ Params: { id: string } }>): string {
    const id = request.params.id;
    if (!UUID_RE.test(id)) throw new ValidationError('invalid_id', 'switch id must be a UUID');
    return id;
}

export async function listSwitchesHandler(_request: FastifyRequest, reply: FastifyReply) {
    const rows = await listSwitches();
    return reply.send(rows.map(switchDTO));
}

export async function getSwitchHandler(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const row = await getSwitch(idParam(request));
    if (!row) return reply.code(404).send({ code: 'switch_not_found', message: 'switch not found' });
    return reply.send(switchDTO(row));
}

/** Upsert by client id. No Pro gate and no switch cap, and `public_page` actions are accepted. */
export async function putSwitchHandler(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const id = idParam(request);
    const input = parse(createSwitchSchema, request.body);
    const { row, created } = await upsertSwitch(id, input);
    return reply.code(created ? 201 : 200).send(switchDTO(row));
}

export async function checkinHandler(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const row = await checkinSwitch(idParam(request));
    return reply.send(switchDTO(row));
}

export async function putRegionalHandler(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const input = parse(regionalSchema, request.body);
    const row = await fillSwitchRegional(idParam(request), input);
    return reply.send(switchDTO(row));
}

export async function disarmHandler(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const row = await disarmSwitch(idParam(request));
    return reply.send(switchDTO(row));
}

export async function deleteSwitchHandler(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    await deleteSwitch(idParam(request));
    return reply.code(204).send();
}

/** Every live switch, payloads included, as one portable file that the hosted service imports too. */
export async function exportSwitchesHandler(_request: FastifyRequest, reply: FastifyReply) {
    const file = await exportSwitches();
    return reply
        .header('content-disposition', `attachment; filename="${exportFileName(new Date(file.exportedAt))}"`)
        .send(file);
}

/** Recreates the switches of an export file, with the same freedom as a regular save. */
export async function importSwitchesHandler(request: FastifyRequest, reply: FastifyReply) {
    const plan = await planSwitchImport(request.body);
    const report = await applySwitchImport(plan);
    return reply.send(report);
}

export async function putPayloadHandler(
    request: FastifyRequest<{ Params: { id: string; actionId: string } }>,
    reply: FastifyReply,
) {
    const { id, actionId } = request.params;
    if (!UUID_RE.test(id)) throw new ValidationError('invalid_id', 'switch id must be a UUID');
    if (!UUID_RE.test(actionId)) throw new ValidationError('invalid_id', 'action id must be a UUID');
    const input = parse(putPayloadSchema, request.body);
    const row = await putPayload(id, actionId, input);
    return reply.send(payloadAckDTO(row));
}

/**
 * Public. The content-blind bundle a recipient decrypts in the browser. An unknown or
 * expired token and a switch that has not fired all answer 404, so the response never
 * says which it was.
 */
export async function releaseHandler(request: FastifyRequest<{ Params: { token: string } }>, reply: FastifyReply) {
    const token = request.params.token;
    if (typeof token !== 'string' || token.length < 16 || token.length > 64) {
        return reply.code(404).send({ code: 'not_found', message: 'invalid release link' });
    }
    const bundle = await getReleaseBundle(token);
    if (!bundle) return reply.code(404).send({ code: 'not_found', message: 'this release link is not valid' });
    return reply.send({
        switchTitle: bundle.switchTitle,
        firedAt: bundle.firedAt ? bundle.firedAt.toISOString() : null,
        recipientName: bundle.recipientName,
        actions: bundle.actions,
    });
}

/** A public HTML page with its security headers; `render` gets the response's fresh CSP nonce. */
function sendPage(reply: FastifyReply, code: number, render: (nonce: string) => string) {
    const nonce = pageNonce();
    return reply.code(code).type('text/html; charset=utf-8').headers(pageHeaders(nonce)).send(render(nonce));
}

/** Public. The page the fire email links to. */
export async function releasePageHandler(request: FastifyRequest<{ Params: { token: string } }>, reply: FastifyReply) {
    const token = request.params.token;
    if (typeof token !== 'string' || token.length < 16 || token.length > 64) {
        const message = 'This release link is incomplete. Open it again from the email you received.';
        return sendPage(reply, 404, (nonce) => renderNotFoundPage(message, nonce, PAGE_LINKS));
    }
    return sendPage(reply, 200, (nonce) => renderReleasePage(token, nonce, PAGE_LINKS));
}

/** GET /vendor/:file, public: what the pages load from this instance instead of a CDN (see shared/vendor.ts). */
export async function vendorHandler(request: FastifyRequest<{ Params: { file: string } }>, reply: FastifyReply) {
    const file = vendorFile(request.params.file);
    if (!file) return reply.code(404).send({ code: 'not_found', message: 'not found' });
    return reply
        .type(file.type)
        .header('cache-control', 'public, max-age=86400')
        .send(await file.bytes);
}

/** Public and indexable: a `public_page` action's content once its switch has fired. */
export async function publicPageHandler(request: FastifyRequest<{ Params: { slug: string } }>, reply: FastifyReply) {
    const slug = request.params.slug;
    const page = slug ? await getPublicPage(slug) : null;
    if (!page) {
        return sendPage(reply, 404, (nonce) =>
            renderNotFoundPage('No public page is published at this address. Check the link.', nonce, PAGE_LINKS),
        );
    }
    return sendPage(reply, 200, (nonce) =>
        renderPublicPage(
            { title: page.title, content: page.content, publishedAt: page.publishedAt },
            nonce,
            PAGE_LINKS,
        ),
    );
}
