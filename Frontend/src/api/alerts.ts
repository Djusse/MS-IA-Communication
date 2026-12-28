/** Publications échouées ou en retard. */
import api from './axios';

export interface PublicationAlert {
    id: string;
    kind: 'failed' | 'late';
    platform: string;
    title: string;
    message: string;
    link: string | null;
    since: string;
}

export const getPublicationAlerts = async (): Promise<PublicationAlert[]> => (
    (await api.get<PublicationAlert[]>('/monitor/alerts')).data
);
