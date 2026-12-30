/** Envois programmés : calendrier, changement de date et annulation. */
import api from './axios';

export type ScheduleKind = 'row' | 'post';
export type ScheduleStatus = 'SCHEDULED' | 'PRODUCING' | 'PUBLISHING' | 'PUBLISHED' | 'SIMULATED' | 'CANCELLED' | 'FAILED';

export interface ScheduleItem {
    id: string;
    /** `row` : contenu importé d'un classeur. `post` : vidéo programmée depuis son projet. */
    kind: ScheduleKind;
    title: string;
    platform: string;
    content_type: string;
    /** Heure de l'application, sans fuseau : elle s'affiche telle quelle. */
    date: string;
    status: ScheduleStatus;
    /** Le contenu est déjà fabriqué. */
    ready: boolean;
    message: string | null;
    url: string | null;
    link: string | null;
}

export const getSchedule = async (start: string, end: string, signal?: AbortSignal): Promise<ScheduleItem[]> => (
    (await api.get<ScheduleItem[]>('/schedule/', { params: { start, end }, signal })).data
);

/** Change la date d'un envoi, ou reprogramme un envoi annulé. `date` : « 2027-01-15T09:30 ». */
export const moveScheduled = async (kind: ScheduleKind, id: string, date: string): Promise<void> => {
    await api.patch(`/schedule/${kind}/${id}`, { date });
};

export const cancelScheduled = async (kind: ScheduleKind, id: string): Promise<void> => {
    await api.post(`/schedule/${kind}/${id}/cancel`);
};

/** Annule tous les envois encore programmés d'une campagne ; renvoie leur nombre. */
export const cancelCampaign = async (batchId: string): Promise<number> => (
    (await api.post<{ cancelled: number }>(`/schedule/batch/${batchId}/cancel`)).data.cancelled
);
