/** Vues, mentions J'aime et commentaires d'une publication. Un chiffre inconnu n'est pas affiché. */
import { Eye, Heart, MessageCircle, Share2, type LucideIcon } from 'lucide-react';
import type { PostMetrics } from '../../api/videos';
import { formatDateTime } from '../../utils/date';

const compact = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });
const exact = new Intl.NumberFormat('fr-FR');

const PostResults = ({ metrics, className = '' }: { metrics: PostMetrics; className?: string }) => {
    // LinkedIn ne compte pas de « vues » pour un message, seulement des affichages.
    const seen = metrics.views ?? metrics.impressions;
    const seenLabel = metrics.views === null && metrics.impressions !== null ? 'affichages' : 'vues';
    const entries = ([
        [Eye, seen, seenLabel],
        [Heart, metrics.likes, 'mentions J’aime'],
        [MessageCircle, metrics.comments, 'commentaires'],
        [Share2, metrics.shares, 'partages'],
    ] as Array<[LucideIcon, number | null, string]>).filter(([, value]) => value !== null);
    if (entries.length === 0) return null;

    return (
        <ul
            aria-label="Résultats"
            title={metrics.synced_at ? `Relevé le ${formatDateTime(metrics.synced_at)}` : undefined}
            className={`flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums text-gray-700 ${className}`}
        >
            {entries.map(([Icon, value, label]) => (
                <li key={label} title={`${exact.format(value ?? 0)} ${label}`} className="inline-flex items-center gap-1.5">
                    <Icon className="h-4 w-4 text-gray-500" aria-hidden="true" />
                    {compact.format(value ?? 0)}
                    <span className="sr-only">{label}</span>
                </li>
            ))}
        </ul>
    );
};

export default PostResults;
