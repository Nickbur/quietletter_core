import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../env.js';
import { formatZonedDay, formatZonedTime, isRussian } from './timezone.js';

/**
 * Mail delivery over SMTP. With EMAIL_DEV_MODE=true, or without SMTP_HOST, each mail is printed to the console
 * instead, so a fresh instance warns and fires end to end with no provider.
 *
 * The core ships no push (OneSignal) or SMS (Twilio) integration: the sweep logs those channels so a self-hoster
 * can wire a provider, and the core carries no third-party SDK. Email is the channel that works standalone, and the
 * one that carries the release link.
 */
let transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
    if (env.EMAIL_DEV_MODE || !env.SMTP_HOST) return null;
    if (!transporter) {
        transporter = nodemailer.createTransport({
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_SECURE,
            auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
        });
    }
    return transporter;
}

interface SendOpts {
    to: string;
    subject: string;
    html: string;
    text: string;
}

async function send({ to, subject, html, text }: SendOpts): Promise<void> {
    const tx = getTransporter();
    if (!tx) {
        // eslint-disable-next-line no-console -- without SMTP the console is where the mail goes
        console.log(`\n[email:dev] to ${to}\n  subject: ${subject}\n  ${text}\n`);
        return;
    }
    await tx.sendMail({ from: env.MAIL_FROM, to, subject, html, text });
}

function escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Mail clients need literal values: these are the Quietletter light-theme tokens (text, muted text, teal, hairline).
const TEXT = '#14262B';
const MUTED = '#52636A';
const LINK = '#1C6B7A';
const BORDER = '#D3DAD6';

function shell(inner: string): string {
    return `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.6;max-width:480px;margin:0 auto;padding:24px;color:${TEXT}">${inner}</div>`;
}

function heading(text: string): string {
    return `<h2 style="font-size:18px;margin:0 0 8px">${escapeHtml(text)}</h2>`;
}

/**
 * Check-in warning to the switch owner, sent during the grace window. `firesAt` is printed on the switch's own clock
 * (`timeZone`; UTC for a switch saved before switches carried a zone).
 */
export async function sendWarningEmail(
    to: string,
    opts: {
        title: string;
        firesAt: Date;
        timeZone: string | null;
        checkinUrl: string;
        /** The switch's language: Russian for `ru`, else English. */
        locale?: string | null;
    },
): Promise<void> {
    const lang = isRussian(opts.locale) ? 'ru' : 'en';
    const when = formatZonedTime(opts.firesAt, opts.timeZone, lang);
    const day = formatZonedDay(opts.firesAt, opts.timeZone, lang);
    const c =
        lang === 'ru'
            ? {
                  subject: `"${opts.title}" сработает ${day}, если не отметиться`,
                  text: `Ваш переключатель Quietletter "${opts.title}" ждёт отметки.\nКрайний срок отметки: ${when}. Если не отметиться, переключатель сработает.\nОтметьтесь в приложении Quietletter (инстанс: ${opts.checkinUrl}).`,
                  lead: `Ваш переключатель ждёт отметки. Крайний срок: <b>${when}</b>. Если не отметиться, переключатель сработает.`,
                  open: 'Откройте приложение Quietletter, чтобы отметиться. Инстанс:',
                  note: 'Если вы этого не ждали, откройте переключатель и проверьте расписание.',
              }
            : {
                  subject: `"${opts.title}" fires on ${day} unless you check in`,
                  text: `Your Quietletter switch "${opts.title}" is waiting for a check-in.\nIf you don't check in, it will fire on ${when}.\nOpen the Quietletter app to check in (instance: ${opts.checkinUrl}).`,
                  lead: `Your switch is waiting for a check-in. If you don't check in, it will fire on <b>${when}</b>.`,
                  open: 'Open the Quietletter app to check in. Instance:',
                  note: "If you didn't expect this, open the switch and check its schedule.",
              };
    await send({
        to,
        subject: c.subject,
        text: c.text,
        html: shell(
            heading(opts.title) +
                `<p style="margin:0 0 12px">${c.lead}</p>` +
                `<p style="margin:0 0 12px">${c.open} <a href="${opts.checkinUrl}" style="color:${LINK}">${opts.checkinUrl}</a></p>` +
                `<p style="color:${MUTED};font-size:13px">${c.note}</p>`,
        ),
    });
}

/** One readable message of a fired switch: the owner's optional Subject + the text. */
export interface ReadableMessage {
    subject?: string | null;
    body: string;
}

/**
 * Fire notification to a recipient. Readable messages travel in the mail itself; encrypted items stay behind the
 * release link, and their passphrase reaches the recipient from the owner, never through this server. Written in the
 * switch's language, the best guess at the recipients' own: they have no account.
 */
export async function sendFireEmail(
    to: string,
    opts: {
        switchTitle: string;
        recipientName?: string | null;
        readableMessages?: ReadableMessage[];
        releaseUrl?: string | null;
        publicUrls?: string[];
        /** The switch's language: Russian for `ru`, else English. */
        locale?: string | null;
    },
): Promise<void> {
    const ru = isRussian(opts.locale);
    const name = opts.recipientName;
    const c = ru
        ? {
              hello: name ? `Здравствуйте, ${name},` : 'Здравствуйте,',
              subject: `Вам кое-что оставили: ${opts.switchTitle}`,
              heading: 'Вам кое-что оставили',
              intro: `Это подготовили для вас заранее в Quietletter ("${opts.switchTitle}") и сейчас отправили.`,
              textIntro: `Через Quietletter ("${opts.switchTitle}") для вас кое-что оставили.`,
              releaseLead: 'Зашифрованное открывается здесь:',
              releaseCta: 'Открыть то, что вам оставили',
              releaseNote:
                  'Понадобится парольная фраза, которую вам передал отправитель. Сервер не может прочитать зашифрованное и не может восстановить фразу.',
              releaseText: (url: string) =>
                  `Зашифрованное открывается здесь: ${url} (понадобится парольная фраза, которую вам передал отправитель).`,
              publicLead: 'Эти страницы теперь открыты для всех:',
              publicText: 'Публичные страницы:',
          }
        : {
              hello: name ? `Hello ${name},` : 'Hello,',
              subject: `Something was left for you: ${opts.switchTitle}`,
              heading: 'Something was left for you',
              intro: `This was prepared for you in advance with Quietletter ("${opts.switchTitle}") and has now been sent.`,
              textIntro: `Something was left for you through Quietletter ("${opts.switchTitle}").`,
              releaseLead: 'The encrypted items open here:',
              releaseCta: 'Open what was left for you',
              releaseNote:
                  "You'll need the passphrase the sender shared with you. The server can't read what's encrypted and can't recover the passphrase.",
              releaseText: (url: string) =>
                  `Open the encrypted items here: ${url} (you'll need the passphrase the sender shared with you).`,
              publicLead: 'These pages are now public:',
              publicText: 'Public pages:',
          };
    const messages = (opts.readableMessages ?? [])
        .filter((m) => m.body && m.body.trim())
        .map((m) => ({ subject: m.subject?.trim() || null, body: m.body }));
    const messagesHtml = messages
        .map(
            (m) =>
                (m.subject ? `<p style="font-weight:600;margin:16px 0 0">${escapeHtml(m.subject)}</p>` : '') +
                `<div style="border:1px solid ${BORDER};border-radius:10px;padding:12px 16px;margin:${m.subject ? '4px' : '12px'} 0 12px;white-space:pre-wrap">${escapeHtml(m.body)}</div>`,
        )
        .join('');
    const releaseHtml = opts.releaseUrl
        ? `<p style="margin:16px 0 4px">${c.releaseLead}</p>` +
          `<p style="margin:4px 0 16px"><a href="${opts.releaseUrl}" style="color:${LINK};font-weight:600">${c.releaseCta}</a></p>` +
          `<p style="color:${MUTED};font-size:13px">${c.releaseNote}</p>`
        : '';
    const publicUrls = (opts.publicUrls ?? []).filter(Boolean);
    const publicHtml = publicUrls.length
        ? `<p style="margin:16px 0 4px">${c.publicLead}</p>` +
          publicUrls
              .map((u) => `<p style="margin:2px 0"><a href="${u}" style="color:${LINK}">${escapeHtml(u)}</a></p>`)
              .join('')
        : '';
    const textParts = [
        c.hello,
        c.textIntro,
        ...messages.map((m) => (m.subject ? `${m.subject}\n${m.body}` : m.body)),
        opts.releaseUrl ? c.releaseText(opts.releaseUrl) : '',
        ...(publicUrls.length ? [c.publicText, ...publicUrls] : []),
    ].filter(Boolean);
    await send({
        to,
        subject: c.subject,
        text: textParts.join('\n\n'),
        html: shell(
            `<p style="margin:0 0 8px">${escapeHtml(c.hello)}</p>` +
                heading(c.heading) +
                `<p style="margin:0 0 8px">${escapeHtml(c.intro)}</p>` +
                messagesHtml +
                releaseHtml +
                publicHtml,
        ),
    });
}
