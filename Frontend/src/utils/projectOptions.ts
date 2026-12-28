/** Types d'offre reconnus par le serveur pour choisir les termes et le modèle de script. */
export const OFFER_CATEGORIES = [
    { value: 'LOGICIEL', label: 'Logiciel ou application' },
    { value: 'FORMATION', label: 'Formation' },
    { value: 'SERVICE', label: 'Service ou conseil' },
    { value: 'PRODUIT', label: 'Produit physique' },
] as const;

/** Accepte aussi les anciens libellés enregistrés (« Service/Conseil »…). */
export const normalizeCategory = (raw?: string | null): string => {
    const value = (raw ?? '').trim().toUpperCase();
    return OFFER_CATEGORIES.find((option) => value.startsWith(option.value))?.value ?? 'LOGICIEL';
};
