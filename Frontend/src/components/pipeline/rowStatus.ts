/** Libellé et couleur de chaque état d'une ligne de production. */
import type { StatusTone } from '../ui/StatusPill';

const ROW_STATUS: Record<string, { label: string; tone: StatusTone }> = {
    PENDING: { label: 'En attente', tone: 'neutral' },
    SCHEDULED: { label: 'Planifiée', tone: 'info' },
    ROUTING: { label: 'Préparation', tone: 'progress' },
    GENERATING: { label: 'Rédaction', tone: 'progress' },
    TTS: { label: 'Voix off', tone: 'progress' },
    SRT: { label: 'Sous-titres', tone: 'progress' },
    COMPOSING: { label: 'Montage', tone: 'progress' },
    PUBLISHING: { label: 'Publication', tone: 'progress' },
    READY: { label: 'Prête', tone: 'success' },
    PUBLISHED: { label: 'Publiée', tone: 'success' },
    FAILED: { label: 'Échec', tone: 'danger' },
};

/** États qui n'évoluent plus sans action de l'utilisateur. */
const FINAL = ['READY', 'PUBLISHED', 'FAILED'];
const PRODUCTION = ['PENDING', 'ROUTING', 'GENERATING', 'TTS', 'SRT', 'COMPOSING', 'READY'];

export const rowStatus = (status: string) => ROW_STATUS[status] ?? { label: status, tone: 'neutral' as const };
export const isFinal = (status: string): boolean => FINAL.includes(status);
export const isPlayable = (status: string): boolean => status === 'READY' || status === 'PUBLISHED';

/** Avancement de la fabrication d'une vidéo, de 0 à 100. */
export const productionProgress = (status: string): number => {
    const index = PRODUCTION.indexOf(status);
    return index < 0 ? 100 : Math.round(((index + 1) / PRODUCTION.length) * 100);
};
