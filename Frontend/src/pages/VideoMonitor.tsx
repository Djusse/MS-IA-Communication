/** Toutes les vidéos et tous les messages du compte, mis à jour en temps réel. */
import { useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, Film, Loader2, Play, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getVideoStreamProxyUrl } from '../api/pipeline';
import {
    getLegacyVideoStreamProxyUrl, getVideoMonitor,
    type MonitorContentType, type PublicationStatus, type VideoMonitorItem, type VideoStatus,
} from '../api/videos';
import Button from '../components/Button';
import PostResults from '../components/publications/PostResults';
import PublicationAlerts from '../components/publications/PublicationAlerts';
import VideoPlayer from '../components/pipeline/VideoPlayer';
import { EmptyState } from '../components/ui/EmptyState';
import { Notice } from '../components/ui/Notice';
import { PageHeader } from '../components/ui/PageHeader';
import { Pagination } from '../components/ui/Pagination';
import { PlatformIcon, platformLabel } from '../components/ui/PlatformIcon';
import { StatusPill, type StatusTone } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/toastContext';
import { copyText } from '../utils/clipboard';
import { formatDateTime } from '../utils/date';
import { errorMessage } from '../utils/errors';

const PAGE_SIZE = 12;

const STATUSES: Record<VideoStatus, { label: string; tone: StatusTone }> = {
    PENDING: { label: 'En attente', tone: 'neutral' },
    GENERATING: { label: 'En fabrication', tone: 'progress' },
    PROCESSING: { label: 'En montage', tone: 'progress' },
    READY: { label: 'Prêt', tone: 'success' },
    FAILED: { label: 'Échec', tone: 'danger' },
    CANCELLED: { label: 'Annulé', tone: 'neutral' },
};
const PUBLICATIONS: Record<PublicationStatus, { label: string; tone: StatusTone }> = {
    NOT_PUBLISHED: { label: 'Non publié', tone: 'neutral' },
    SCHEDULED: { label: 'Planifié', tone: 'info' },
    PUBLISHING: { label: 'Envoi en cours', tone: 'progress' },
    PUBLISHED: { label: 'Publié', tone: 'success' },
    FAILED: { label: 'Refusé', tone: 'danger' },
};

type Group = 'ALL' | 'ACTIVE' | 'READY' | 'FAILED';
const GROUPS: Array<{ id: Group; label: string; matches: (status: VideoStatus) => boolean }> = [
    { id: 'ALL', label: 'Tout', matches: () => true },
    { id: 'ACTIVE', label: 'En cours', matches: (status) => ['PENDING', 'GENERATING', 'PROCESSING'].includes(status) },
    { id: 'READY', label: 'Prêts', matches: (status) => status === 'READY' },
    { id: 'FAILED', label: 'En échec', matches: (status) => status === 'FAILED' },
];

/** Adresse de lecture qui n'expire pas, contrairement aux liens signés du stockage. */
const streamUrl = (item: VideoMonitorItem): string | null => {
    if (!item.source_id || item.status !== 'READY' || item.content_type !== 'video') return null;
    return item.source === 'pipeline_row'
        ? getVideoStreamProxyUrl(item.source_id)
        : getLegacyVideoStreamProxyUrl(item.source_id);
};

const VideoMonitor = () => {
    const notify = useToast();
    const [items, setItems] = useState<VideoMonitorItem[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [live, setLive] = useState(false);
    const [group, setGroup] = useState<Group>('ALL');
    const [content, setContent] = useState<'ALL' | MonitorContentType>('ALL');
    const [publication, setPublication] = useState<'ALL' | PublicationStatus>('ALL');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [playing, setPlaying] = useState<VideoMonitorItem | null>(null);

    useEffect(() => {
        let stopped = false;
        let source: EventSource | null = null;
        let timer: number | undefined;
        let delay = 1000;

        getVideoMonitor()
            .then((data) => { if (!stopped) setItems((current) => current ?? data); })
            .catch((reason) => { if (!stopped) setError(errorMessage(reason, 'Les médias n’ont pas pu être chargés.')); });

        const connect = () => {
            source = new EventSource(`/api/monitor/videos/stream?token=${encodeURIComponent(localStorage.getItem('token') ?? '')}`);
            source.onopen = () => { setLive(true); delay = 1000; };
            source.addEventListener('videos_update', (event) => {
                setItems(JSON.parse((event as MessageEvent<string>).data) as VideoMonitorItem[]);
                setError(null);
            });
            source.onerror = () => {
                setLive(false);
                source?.close();
                if (stopped) return;
                timer = window.setTimeout(connect, delay);
                delay = Math.min(delay * 2, 15000);
            };
        };
        connect();
        return () => {
            stopped = true;
            window.clearTimeout(timer);
            source?.close();
        };
    }, []);

    const matching = useMemo(() => {
        const needle = search.trim().toLowerCase();
        return (items ?? []).filter((item) => (
            (content === 'ALL' || item.content_type === content)
            && (publication === 'ALL' || item.publication_status === publication)
            && (!needle || [item.project_name, item.platform, item.message_text].some((value) => value?.toLowerCase().includes(needle)))
        ));
    }, [items, content, publication, search]);
    const selected = GROUPS.find(({ id }) => id === group) ?? GROUPS[0];
    const visible = matching.filter(({ status }) => selected.matches(status));
    const lastPage = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
    const currentPage = Math.min(page, lastPage);

    const handleCopy = async (text: string) => {
        const copied = await copyText(text);
        notify(copied ? 'Message copié.' : 'Le navigateur a refusé la copie.', copied ? 'success' : 'error');
    };

    return (
        <div className="mx-auto max-w-7xl">
            <PageHeader
                title="Suivi des médias"
                description="Vidéos et messages de tous vos projets."
                actions={<StatusPill tone={live ? 'success' : 'warning'}>{live ? 'En direct' : 'Reconnexion'}</StatusPill>}
            />

            <PublicationAlerts />

            <section className="panel">
                <div className="no-scrollbar flex gap-1 overflow-x-auto border-b border-gray-200 px-3" role="tablist" aria-label="État des médias">
                    {GROUPS.map(({ id, label, matches }) => (
                        <button
                            key={id}
                            type="button"
                            role="tab"
                            aria-selected={id === group}
                            onClick={() => { setGroup(id); setPage(1); }}
                            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-3.5 text-sm font-medium ${id === group ? 'border-primary text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-900'}`}
                        >
                            {label} <span className="ml-1 tabular-nums text-gray-500">{matching.filter(({ status }) => matches(status)).length}</span>
                        </button>
                    ))}
                </div>
                <div className="grid gap-3 border-b border-gray-200 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_12rem_13rem]">
                    <label className="relative sm:col-span-2 lg:col-span-1">
                        <span className="sr-only">Rechercher</span>
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
                        <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Projet, réseau ou texte" className="field pl-9" />
                    </label>
                    <select aria-label="Type de contenu" value={content} onChange={(event) => { setContent(event.target.value as typeof content); setPage(1); }} className="field">
                        <option value="ALL">Vidéos et messages</option>
                        <option value="video">Vidéos</option>
                        <option value="message_linkedin">Messages LinkedIn</option>
                    </select>
                    <select aria-label="Publication" value={publication} onChange={(event) => { setPublication(event.target.value as typeof publication); setPage(1); }} className="field">
                        <option value="ALL">Toutes publications</option>
                        {Object.entries(PUBLICATIONS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                </div>

                {error && <Notice tone="danger" className="m-4">{error}</Notice>}
                {items === null && !error && (
                    <p className="flex items-center justify-center gap-2 py-20 text-sm text-gray-500" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Chargement des médias</p>
                )}
                {items && visible.length === 0 && (
                    <EmptyState
                        icon={Film}
                        title={items.length ? 'Aucun média ne correspond' : 'Aucun média pour le moment'}
                        description={items.length ? 'Modifiez la recherche ou les filtres.' : 'Vos vidéos et messages apparaîtront ici dès leur lancement.'}
                    />
                )}
                <ul className="divide-y divide-gray-200">
                    {visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE).map((item) => {
                        const status = STATUSES[item.status] ?? { label: item.status, tone: 'neutral' as const };
                        const published = PUBLICATIONS[item.publication_status] ?? PUBLICATIONS.NOT_PUBLISHED;
                        const isVideo = item.content_type === 'video';
                        return (
                            <li key={item.id} className="grid items-center gap-x-6 gap-y-3 px-5 py-4 md:grid-cols-[minmax(0,1fr)_auto_10rem]">
                                <div className="flex min-w-0 items-start gap-3">
                                    <PlatformIcon platform={item.platform || ''} className="mt-0.5 h-5 w-5" />
                                    <div className="min-w-0">
                                        {item.project_id
                                            ? <Link to={`/projects/${item.project_id}/summary`} className="font-semibold text-gray-900 hover:text-primary">{item.project_name}</Link>
                                            : <span className="font-semibold text-gray-900">{item.project_name}</span>}
                                        <p className="text-sm text-gray-500">
                                            {isVideo ? 'Vidéo' : 'Message'}{item.platform ? ` ${platformLabel(item.platform)}` : ''}, version {item.version}, {formatDateTime(item.updated_at)}
                                        </p>
                                        {item.message_text && <p className="mt-1 line-clamp-2 text-sm text-gray-600">{item.message_text}</p>}
                                        {item.metrics && <PostResults metrics={item.metrics} className="mt-1.5" />}
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <StatusPill tone={status.tone}>{status.label}</StatusPill>
                                    <StatusPill tone={published.tone}>{published.label}</StatusPill>
                                </div>
                                <div className="flex gap-1 md:justify-end">
                                    {streamUrl(item) && <Button size="sm" variant="secondary" onClick={() => setPlaying(item)}><Play className="h-4 w-4" aria-hidden="true" /> Voir</Button>}
                                    {item.message_text && <Button size="sm" variant="ghost" onClick={() => void handleCopy(item.message_text ?? '')}><Copy className="h-4 w-4" aria-hidden="true" /> Copier</Button>}
                                    {item.published_url && (
                                        <a href={item.published_url} target="_blank" rel="noreferrer" aria-label="Ouvrir la publication" className="rounded-lg p-2 text-primary hover:bg-brand-50"><ExternalLink className="h-4 w-4" /></a>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
                <Pagination page={currentPage} pageSize={PAGE_SIZE} total={visible.length} onChange={setPage} />
            </section>
            {playing && (
                <VideoPlayer
                    src={streamUrl(playing) ?? ''}
                    title={playing.project_name}
                    fileName={`${playing.project_name}-v${playing.version}.mp4`}
                    onClose={() => setPlaying(null)}
                />
            )}
        </div>
    );
};

export default VideoMonitor;
