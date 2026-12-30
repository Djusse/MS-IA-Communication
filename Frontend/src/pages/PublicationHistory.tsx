/** Envois d'un projet vers les réseaux, réels ou simulés. */
import { ExternalLink, Send } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { getProjectPosts } from '../api/publications';
import HistoryPage from '../components/project/HistoryPage';
import ScheduleButton from '../components/schedule/ScheduleButton';
import PostResults from '../components/publications/PostResults';
import { postStatus } from '../components/project/Publication/utils/postStatus';
import { PlatformIcon, platformLabel } from '../components/ui/PlatformIcon';
import { StatusPill } from '../components/ui/StatusPill';
import { useProjectHistory } from '../hooks/useProjectHistory';
import { formatDateTime, parseServerDate, toInputDate } from '../utils/date';

const PublicationHistory = () => {
    const { projectId = '' } = useParams<{ projectId: string }>();
    const { items, projectName, error, reload } = useProjectHistory(projectId, getProjectPosts);

    return (
        <HistoryPage
            title="Historique des publications"
            projectName={projectName}
            items={items}
            error={error}
            empty={{ icon: Send, title: 'Aucune publication pour l’instant', description: 'Les envois vers vos réseaux apparaîtront ici, avec leur résultat.' }}
            renderItem={(post) => {
                const { label, tone } = postStatus(post.status);
                const text = post.title || post.description;
                return (
                    <li key={post.id} className="px-5 py-4">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                            <PlatformIcon platform={post.platform} className="h-5 w-5" />
                            <div className="min-w-[11rem] flex-1">
                                <p className="font-semibold text-gray-900">{platformLabel(post.platform)}</p>
                                <p className="text-sm text-gray-500">{formatDateTime(post.published_at || post.scheduled_at || post.created_at)}</p>
                            </div>
                            <StatusPill tone={tone}>{label}</StatusPill>
                            {post.scheduled_at && (post.status === 'pending' || post.status === 'cancelled') && (
                                <ScheduleButton
                                    item={{
                                        id: post.id, kind: 'post', title: post.title || projectName || 'Vidéo', platform: post.platform,
                                        date: toInputDate(parseServerDate(post.scheduled_at)), status: post.status === 'pending' ? 'SCHEDULED' : 'CANCELLED',
                                    }}
                                    onChanged={() => void reload()}
                                />
                            )}
                            {post.post_url?.startsWith('https://') && (
                                <a href={post.post_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                                    Voir en ligne <ExternalLink className="h-4 w-4" aria-hidden="true" />
                                </a>
                            )}
                        </div>
                        {text && <p className="mt-2 line-clamp-2 text-sm text-gray-600">{text}</p>}
                        {post.metrics && <PostResults metrics={post.metrics} className="mt-2" />}
                        {post.metrics?.note && !post.metrics.synced_at && <p className="mt-2 text-sm text-gray-500">{post.metrics.note}</p>}
                        {(tone === 'danger' || tone === 'warning' || tone === 'progress') && post.error && <p className={`mt-2 break-words text-sm ${tone === 'danger' ? 'text-red-700' : 'text-gray-600'}`}>{post.error}</p>}
                    </li>
                );
            }}
        />
    );
};

export default PublicationHistory;
