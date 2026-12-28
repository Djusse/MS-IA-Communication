/** Publications échouées ou en retard, avec la raison et l'endroit où agir. */
import { useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePublicationAlerts } from '../../context/publicationAlerts';
import { formatDateTime } from '../../utils/date';
import Button from '../Button';
import { PlatformIcon, platformLabel } from '../ui/PlatformIcon';
import { StatusPill } from '../ui/StatusPill';

const SHOWN = 3;

const PublicationAlerts = () => {
    const { alerts, dismiss } = usePublicationAlerts();
    const [expanded, setExpanded] = useState(false);
    if (alerts.length === 0) return null;
    const visible = expanded ? alerts : alerts.slice(0, SHOWN);

    return (
        <section aria-labelledby="publication-alerts" className="panel mb-6 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-5 py-3">
                <h2 id="publication-alerts" className="font-semibold text-gray-900">
                    {alerts.length === 1 ? 'Une publication demande votre attention' : `${alerts.length} publications demandent votre attention`}
                </h2>
                {alerts.length > 1 && <Button size="sm" variant="ghost" className="-mx-3" onClick={() => dismiss(alerts.map(({ id }) => id))}>Tout masquer</Button>}
            </div>
            <ul className="divide-y divide-gray-200">
                {visible.map(({ id, kind, platform, title, message, link, since }) => (
                    <li key={id} className="flex items-start gap-3 px-5 py-4">
                        <PlatformIcon platform={platform} className="mt-0.5 h-5 w-5" />
                        <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <p className="font-semibold text-gray-900">{title}</p>
                                <StatusPill tone={kind === 'failed' ? 'danger' : 'warning'}>{kind === 'failed' ? 'Échec' : 'En retard'}</StatusPill>
                            </div>
                            <p className="mt-1 break-words text-sm text-gray-700">{message}</p>
                            <p className="mt-1 text-sm text-gray-500">{platformLabel(platform)}, {formatDateTime(since)}</p>
                            {link && (
                                <Link to={link} className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
                                    Voir la publication <ChevronRight className="h-4 w-4" aria-hidden="true" />
                                </Link>
                            )}
                        </div>
                        <button type="button" onClick={() => dismiss([id])} aria-label={`Masquer l’alerte ${title}`} className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900">
                            <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                    </li>
                ))}
            </ul>
            {alerts.length > SHOWN && (
                <div className="border-t border-gray-200 px-5 py-2">
                    <Button size="sm" variant="ghost" onClick={() => setExpanded(!expanded)}>
                        {expanded ? 'Réduire' : alerts.length - SHOWN === 1 ? 'Afficher 1 autre' : `Afficher les ${alerts.length - SHOWN} autres`}
                    </Button>
                </div>
            )}
        </section>
    );
};

export default PublicationAlerts;
