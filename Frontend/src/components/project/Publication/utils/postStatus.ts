/** Libellé et couleur d'une publication, quel que soit le vocabulaire du réseau. */
import type { StatusTone } from '../../../ui/StatusPill';

const GROUPS: Array<{ values: string[]; label: string; tone: StatusTone }> = [
    { values: ['published', 'completed', 'success'], label: 'Publiée', tone: 'success' },
    { values: ['processing', 'uploading', 'publishing'], label: 'En cours d’envoi', tone: 'progress' },
    { values: ['scheduled', 'pending'], label: 'Planifiée', tone: 'info' },
    { values: ['cancelled'], label: 'Non envoyée', tone: 'warning' },
    { values: ['simulated', 'simulation'], label: 'Simulée', tone: 'neutral' },
    { values: ['failed', 'error'], label: 'Échec', tone: 'danger' },
];

export const postStatus = (status?: string | null) =>
    GROUPS.find(({ values }) => values.includes((status ?? '').toLowerCase()))
    ?? { label: status || 'Inconnu', tone: 'neutral' as const };

/** Le réseau n'a pas encore donné sa réponse définitive. */
export const isInFlight = (status?: string | null): boolean => postStatus(status).tone === 'progress';
