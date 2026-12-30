/** Libellé et couleur de chaque état du calendrier. */
import type { ScheduleStatus } from '../../api/schedule';
import type { StatusTone } from '../ui/StatusPill';

export const SCHEDULE_STATUS: Record<ScheduleStatus, { label: string; tone: StatusTone }> = {
    SCHEDULED: { label: 'Programmé', tone: 'info' },
    PRODUCING: { label: 'En fabrication', tone: 'progress' },
    PUBLISHING: { label: 'En cours d’envoi', tone: 'progress' },
    PUBLISHED: { label: 'Publié', tone: 'success' },
    SIMULATED: { label: 'Simulé', tone: 'neutral' },
    CANCELLED: { label: 'Annulé', tone: 'neutral' },
    FAILED: { label: 'Échec', tone: 'danger' },
};

/** Seul un envoi à venir ou annulé peut changer. */
export const isEditable = (status: ScheduleStatus): boolean => status === 'SCHEDULED' || status === 'CANCELLED';
