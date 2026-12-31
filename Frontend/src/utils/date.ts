/**
 * Dates renvoyées par le serveur.
 *
 * Le serveur stocke l'heure UTC et l'envoie sans fuseau (« 2026-03-04T10:00:00 »).
 * Sans précaution le navigateur la lit comme une heure locale : au Cameroun tout
 * s'affichait avec une heure de retard.
 */
export const parseServerDate = (value: string): Date =>
    new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`);

const format = (date: Date, locale: string): string => {
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(locale, {
        day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    }).format(date);
};

export const formatDateTime = (value: string | null | undefined, locale = 'fr-FR'): string =>
    (value ? format(parseServerDate(value), locale) : '');

/** Date prévue dans un classeur ou une feuille : c'est déjà l'heure locale, affichée telle qu'elle est écrite. */
export const formatPlannedDate = (value: string | null | undefined, locale = 'fr-FR'): string =>
    (value ? format(new Date(value), locale) : '');

/** Date et heure locales au format des champs du navigateur : « 2027-01-15T09:30 ». */
export const toInputDate = (date: Date): string => {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
