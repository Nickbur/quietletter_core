import 'dotenv/config';
import { z } from 'zod';

/**
 * Validated runtime configuration for the Quietletter continuity core.
 *
 * The server has one owner: no users, projects, client ids or entitlements, and no
 * limits. The owner authenticates with a static bearer token (`OWNER_TOKEN`); the
 * release and public-page routes are open, scoped by token or slug.
 *
 * Email is optional: without an SMTP host (or with EMAIL_DEV_MODE=true) mail is
 * printed to the console. Push and SMS warnings always go to the console, because
 * the core ships no OneSignal or Twilio integration (see README).
 */

/** A switch-like env value: "true", "1", "yes" or "on" mean true; blank means the default. */
function boolEnv(def: boolean) {
    return z
        .preprocess((v) => {
            if (v === undefined || v === '') return def;
            if (typeof v === 'boolean') return v;
            const s = String(v).trim().toLowerCase();
            return s === 'true' || s === '1' || s === 'yes' || s === 'on';
        }, z.boolean())
        .default(def);
}

const schema = z.object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().positive().max(65535).default(8080),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    /** PostgreSQL connection string. Required. */
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

    /**
     * The single owner's bearer token. Every `/v1/switches*` call must send
     * `Authorization: Bearer <OWNER_TOKEN>`. Generate a strong one, e.g.
     * `openssl rand -hex 32`. The 16-character minimum is there because whoever
     * guesses the token can disarm or reconfigure every switch.
     */
    OWNER_TOKEN: z.string().min(16, 'OWNER_TOKEN must be at least 16 characters'),

    /**
     * Public base URL of this instance (no trailing slash), used to build the
     * release links in fire emails and the public-page URLs.
     */
    PUBLIC_URL: z
        .string()
        .url()
        .default('http://localhost:8080')
        .transform((u) => u.replace(/\/+$/, '')),

    /**
     * Footer links on the public pages (release, public page, not-found): the user guide
     * and the legal documents. They default to Quietletter's own; an operator running an
     * instance for other people points PRIVACY_URL / TERMS_URL at their own documents.
     */
    DOCS_URL: z.string().url().default('https://docs.burakov.net/quietletter'),
    PRIVACY_URL: z.string().url().default('https://burakov.net/projects/quietletter/privacy'),
    TERMS_URL: z.string().url().default('https://burakov.net/projects/quietletter/terms'),

    /** In-process sweep cadence in seconds. 0 disables the interval (use cron instead). */
    SWEEP_INTERVAL_SECONDS: z.coerce.number().int().nonnegative().max(86_400).default(60),

    /**
     * How long after firing the server keeps encrypted payloads + release tokens
     * before the retention purge deletes them. Also the release-link lifetime.
     */
    FIRE_RETENTION_DAYS: z.coerce.number().int().positive().max(3650).default(90),

    /**
     * Where owner check-in warning emails go; unset, warnings only reach the console.
     * A `.env` file carries an empty string for a blank value, so that is turned into
     * unset before the email check runs.
     */
    OWNER_EMAIL: z.preprocess((v) => (v === '' ? undefined : v), z.string().email().optional()),
    /** When true (or when SMTP_HOST is unset), email is printed to the console. */
    EMAIL_DEV_MODE: boolEnv(false),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().max(65535).default(587),
    SMTP_SECURE: boolEnv(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    MAIL_FROM: z.string().default('Quietletter <no-reply@quietletter.local>'),
});

/**
 * `env/env.prod` doubles as the operator template, and its unfilled values start with REPLACE_ME. No variable may
 * keep one: a placeholder SMTP host would let the server start and then fail every warning and release e-mail.
 */
const PLACEHOLDER = /^REPLACE_ME/;

const parsed = schema.safeParse(process.env);
const placeholders = Object.keys(schema.shape).filter((name) => PLACEHOLDER.test(process.env[name] ?? ''));
if (!parsed.success || placeholders.length > 0) {
    const issues = parsed.success ? [] : parsed.error.issues.filter((i) => !placeholders.includes(String(i.path[0])));
    const lines = [
        ...placeholders.map((name) => `  - ${name}: still holds its REPLACE_ME placeholder`),
        ...issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`),
    ];
    // eslint-disable-next-line no-console -- runs before the app and its logger exist
    console.error(`[env] invalid configuration:\n${lines.join('\n')}`);
    process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
