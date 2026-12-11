/**
 * Time zone helpers. A switch carries the IANA zone of the device that last saved it (`Europe/Kyiv`): its cadence
 * steps on that calendar (logic.ts) and the warning email shows the fire time on that clock. The hosted API keeps
 * the same rules in its own `shared/timezone.ts`.
 */

/** True when `zone` is an IANA time zone name the runtime can compute in (bare offsets are rejected). */
export function isValidTimeZone(zone: string | null | undefined): zone is string {
    if (!zone || !/^[A-Za-z]/.test(zone)) return false;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: zone });
        return true;
    } catch {
        return false;
    }
}

type MailLanguage = 'en' | 'ru';

const INTL_LOCALES: Record<MailLanguage, string> = { en: 'en-US', ru: 'ru-RU' };

/** A switch saved before switches carried a zone, or with an unknown one, is printed in UTC. */
function printableZone(timeZone: string | null | undefined): string {
    return isValidTimeZone(timeZone) ? timeZone : 'UTC';
}

/**
 * An instant on a zone's wall clock for an email, naming the zone, e.g.
 * "Wednesday, August 5, 2026 at 9:00 AM (Europe/Kyiv)" or, in Russian,
 * "среда, 5 августа 2026 г. в 09:00 (Europe/Kyiv)".
 */
export function formatZonedTime(at: Date, timeZone: string | null | undefined, lang: MailLanguage = 'en'): string {
    const zone = printableZone(timeZone);
    const options = { dateStyle: 'full', timeStyle: 'short', timeZone: zone } as const;
    return `${new Intl.DateTimeFormat(INTL_LOCALES[lang], options).format(at)} (${zone})`;
}

/** The day alone on the same clock, short enough for a subject line: "August 5" / "5 августа". */
export function formatZonedDay(at: Date, timeZone: string | null | undefined, lang: MailLanguage = 'en'): string {
    const options = { day: 'numeric', month: 'long', timeZone: printableZone(timeZone) } as const;
    return new Intl.DateTimeFormat(INTL_LOCALES[lang], options).format(at);
}

/** Russian email copy for a `ru*` switch language; every other language (or none) gets English. */
export function isRussian(locale: string | null | undefined): boolean {
    return (locale ?? '').toLowerCase().startsWith('ru');
}
