/** Surveille les publications sur toutes les pages et prévient dès qu'une échoue ou tarde. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getPublicationAlerts, type PublicationAlert } from '../api/alerts';
import { platformLabel } from '../components/ui/PlatformIcon';
import { useToast } from '../components/ui/toastContext';
import { PublicationAlertsContext } from './publicationAlerts';

const STORAGE_KEY = 'dismissed_publication_alerts';
const REFRESH_MS = 60_000;

const readDismissed = (): string[] => {
    try {
        const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
        return Array.isArray(stored) ? stored.map(String) : [];
    } catch {
        return [];
    }
};

const PublicationAlertsProvider = ({ children }: { children: ReactNode }) => {
    const notify = useToast();
    const [received, setReceived] = useState<PublicationAlert[]>([]);
    const [dismissed, setDismissed] = useState(readDismissed);
    // Au premier relevé, rien n'est « nouveau » : la page montre déjà la liste.
    const known = useRef<Set<string> | null>(null);

    useEffect(() => {
        let active = true;
        const load = () => getPublicationAlerts()
            .then((alerts) => {
                if (!active) return;
                const fresh = known.current ? alerts.filter(({ id }) => !known.current?.has(id)) : [];
                known.current = new Set(alerts.map(({ id }) => id));
                setReceived(alerts);
                if (fresh.length === 1) {
                    const [{ kind, platform, title }] = fresh;
                    notify(`${title} : ${kind === 'failed' ? 'échec' : 'retard'} sur ${platformLabel(platform)}.`, 'error');
                } else if (fresh.length > 1) {
                    notify(`${fresh.length} publications demandent votre attention.`, 'error');
                }
            })
            .catch((error) => console.error('Alertes indisponibles', error));
        void load();
        const timer = window.setInterval(load, REFRESH_MS);
        return () => {
            active = false;
            window.clearInterval(timer);
        };
    }, [notify]);

    const dismiss = useCallback((ids: string[]) => {
        setDismissed((current) => {
            const live = new Set(received.map(({ id }) => id));
            // Les alertes disparues du serveur n'ont plus besoin d'être retenues.
            const next = [...new Set([...current, ...ids])].filter((id) => live.has(id));
            localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
            return next;
        });
    }, [received]);

    const value = useMemo(
        () => ({ alerts: received.filter(({ id }) => !dismissed.includes(id)), dismiss }),
        [received, dismissed, dismiss],
    );
    return <PublicationAlertsContext.Provider value={value}>{children}</PublicationAlertsContext.Provider>;
};

export default PublicationAlertsProvider;
