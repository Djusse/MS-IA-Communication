/** Versions de la vidéo d'un projet : regarder, télécharger, publier, supprimer. */
import { useState } from 'react';
import { Download, Film, Play, Trash2 } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { deleteVideoVersion, getLegacyVideoStreamProxyUrl, getVideoHistory, type VideoHistoryItem } from '../api/videos';
import VideoPlayer from '../components/pipeline/VideoPlayer';
import { rowStatus } from '../components/pipeline/rowStatus';
import HistoryPage from '../components/project/HistoryPage';
import { ConfirmDialog } from '../components/ui/Modal';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/toastContext';
import { useProjectHistory } from '../hooks/useProjectHistory';
import { formatDateTime } from '../utils/date';
import { downloadUrl } from '../utils/download';
import { errorMessage } from '../utils/errors';

const ICON_BUTTON = 'rounded-lg p-2.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40';

const VideoHistory = () => {
    const { projectId = '' } = useParams<{ projectId: string }>();
    const { items, projectName, error, reload } = useProjectHistory(projectId, getVideoHistory);
    const notify = useToast();
    const [watching, setWatching] = useState<VideoHistoryItem | null>(null);
    const [deleting, setDeleting] = useState<VideoHistoryItem | null>(null);
    const [busy, setBusy] = useState(false);
    const fileName = (video: VideoHistoryItem) => `${projectName || 'video'} v${video.version}.mp4`;

    const download = async (video: VideoHistoryItem) => {
        setBusy(true);
        try {
            await downloadUrl(getLegacyVideoStreamProxyUrl(video.id), fileName(video));
        } catch {
            notify('La vidéo n’a pas pu être téléchargée.', 'error');
        } finally {
            setBusy(false);
        }
    };

    const remove = async (video: VideoHistoryItem) => {
        setBusy(true);
        try {
            await deleteVideoVersion(video.id);
            await reload();
            notify('Vidéo supprimée.');
            setDeleting(null);
        } catch (failure) {
            notify(errorMessage(failure, 'La vidéo n’a pas pu être supprimée.'), 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <HistoryPage
            title="Historique des vidéos"
            projectName={projectName}
            items={items}
            error={error}
            empty={{ icon: Film, title: 'Aucune vidéo pour l’instant', description: 'Chaque vidéo fabriquée pour ce projet apparaîtra ici.' }}
            renderItem={(video) => {
                const { label, tone } = rowStatus(video.status === 'PROCESSING' ? 'GENERATING' : video.status);
                const ready = video.status === 'READY';
                return (
                    <li key={video.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                        <div className="min-w-[11rem] flex-1">
                            <p className="font-semibold text-gray-900">Version {video.version}</p>
                            <p className="text-sm text-gray-500">{formatDateTime(video.updated_at)}</p>
                        </div>
                        <StatusPill tone={tone}>{video.status === 'PROCESSING' ? 'En fabrication' : label}</StatusPill>
                        <div className="flex items-center">
                            {ready && (
                                <>
                                    <Link to={`/projects/${projectId}/publication?sequenceId=${video.id}`} className="rounded-lg px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">Publier</Link>
                                    <button type="button" title="Regarder" aria-label={`Regarder la version ${video.version}`} onClick={() => setWatching(video)} className={ICON_BUTTON}><Play className="h-4 w-4" /></button>
                                    <button type="button" title="Télécharger" aria-label={`Télécharger la version ${video.version}`} disabled={busy} onClick={() => void download(video)} className={ICON_BUTTON}><Download className="h-4 w-4" /></button>
                                </>
                            )}
                            <button type="button" title="Supprimer" aria-label={`Supprimer la version ${video.version}`} disabled={busy} onClick={() => setDeleting(video)} className="rounded-lg p-2.5 text-gray-500 hover:bg-red-50 hover:text-red-700"><Trash2 className="h-4 w-4" /></button>
                        </div>
                    </li>
                );
            }}
        >
            {watching && <VideoPlayer src={getLegacyVideoStreamProxyUrl(watching.id)} title={`${projectName} (version ${watching.version})`} fileName={fileName(watching)} onClose={() => setWatching(null)} />}
            {deleting && (
                <ConfirmDialog
                    title={`Supprimer la version ${deleting.version} ?`}
                    description="La vidéo sera retirée de l’application. Ce qui est déjà en ligne sur vos réseaux y reste."
                    confirmLabel="Supprimer"
                    loading={busy}
                    onConfirm={() => void remove(deleting)}
                    onClose={() => setDeleting(null)}
                />
            )}
        </HistoryPage>
    );
};

export default VideoHistory;
