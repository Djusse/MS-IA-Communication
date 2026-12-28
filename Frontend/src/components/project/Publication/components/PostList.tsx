/** Liste de publications avec leur état, leur date et leur lien public. */
import { ExternalLink } from 'lucide-react';
import { formatDateTime } from '../../../../utils/date';
import { PlatformIcon, platformLabel } from '../../../ui/PlatformIcon';
import { StatusPill } from '../../../ui/StatusPill';
import { postStatus } from '../utils/postStatus';

export interface PostItem {
    id: string;
    platform: string | null;
    status: string;
    post_url?: string | null;
    published_at?: string | null;
    scheduled_at?: string | null;
    error?: string | null;
}

const PostList = ({ posts }: { posts: PostItem[] }) => (
    <ul className="divide-y divide-gray-200">
        {posts.map(({ id, platform, status, post_url: url, published_at: publishedAt, scheduled_at: scheduledAt, error }) => {
            const { label, tone } = postStatus(status);
            const date = publishedAt || scheduledAt;
            return (
                <li key={id} className="py-3">
                    <div className="flex flex-wrap items-center gap-3">
                        <PlatformIcon platform={platform ?? ''} className="h-5 w-5" />
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-gray-900">{platformLabel(platform ?? '') || 'Réseau inconnu'}</p>
                            {date && <p className="text-sm text-gray-500">{formatDateTime(date)}</p>}
                        </div>
                        <StatusPill tone={tone}>{label}</StatusPill>
                        {url && (
                            <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Ouvrir la publication ${platformLabel(platform ?? '')}`} className="rounded-lg p-2 text-primary hover:bg-brand-50">
                                <ExternalLink className="h-4 w-4" />
                            </a>
                        )}
                    </div>
                    {(tone === 'danger' || tone === 'warning') && error && <p className={`mt-2 break-words text-sm ${tone === 'danger' ? 'text-red-700' : 'text-gray-600'}`}>{error}</p>}
                </li>
            );
        })}
    </ul>
);

export default PostList;
