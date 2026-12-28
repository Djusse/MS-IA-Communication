import { createContext, useContext } from 'react';
import type { PublicationAlert } from '../api/alerts';

interface PublicationAlertsValue {
    alerts: PublicationAlert[];
    dismiss: (ids: string[]) => void;
}

export const PublicationAlertsContext = createContext<PublicationAlertsValue>({ alerts: [], dismiss: () => undefined });

/** Alertes de publication à montrer, sans celles déjà masquées. */
export const usePublicationAlerts = (): PublicationAlertsValue => useContext(PublicationAlertsContext);
