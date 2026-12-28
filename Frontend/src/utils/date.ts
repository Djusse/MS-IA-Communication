/**
 * Dates renvoyées par le serveur.
 *
 * Le serveur stocke l'heure UTC et l'envoie sans fuseau (« 2026-03-04T10:00:00 »).
 * Sans précaution le navigateur la lit comme une heure locale : au Cameroun tout
 * s'affichait avec une heure de retard.
 */
export const parseServerDate = (value: string): Date =>
    new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`);

export const formatDateTime = (value: string | null | undefined, locale = 'fr-FR'): string => {
    if (!value) return '';
    const date = parseServerDate(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(locale, {
        day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    }).format(date);
};
