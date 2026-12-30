/** Suivi d'un lot : avancement de chaque contenu, lecture, texte et détails techniques. */
import { useMemo, useState } from 'react';
import { CalendarX, ChevronDown, Copy, ExternalLink, Loader2, Play, RefreshCw, RotateCcw, Send } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getPipelineLogs, getVideoStreamProxyUrl, retryPipelineRow, type PipelineRowStatus, type RowLog } from '../../api/pipeline';
import { copyText } from '../../utils/clipboard';
import { cancelCampaign } from '../../api/schedule';
import { formatPlannedDate } from '../../utils/date';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import ScheduleButton from '../schedule/ScheduleButton';
import { ConfirmDialog } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { PlatformIcon, platformLabel } from '../ui/PlatformIcon';
import { StatusPill } from '../ui/StatusPill';
import { useToast } from '../ui/toastContext';
import { isFinal, isPlayable, isWaitingForDate, productionProgress, rowStatus } from './rowStatus';
import { useBatchRows } from './useBatchRows';
import VideoPlayer from './VideoPlayer';

interface LogStep {
    step?: string;
    status?: string;
    timestamp?: string;
    message?: string;
    error?: string;
}

const RowDetails = ({ log }: { log?: RowLog }) => {
    const steps = (log?.log_data?.steps ?? []) as LogStep[];
    if (!steps.length) return <p className="text-sm text-gray-500">Aucun détail enregistré pour ce contenu.</p>;
    return (
        <ol className="space-y-2 text-sm">
            {steps.map((entry, index) => (
                <li key={`${entry.step}-${index}`} className="flex flex-wrap items-baseline gap-x-3 text-gray-600">
                    <span className="font-medium text-gray-900">{entry.step}</span>
                    {entry.status && <span>{entry.status}</span>}
                    {(entry.error || entry.message) && <span className="w-full break-words text-gray-500">{entry.error || entry.message}</span>}
                </li>
            ))}
        </ol>
    );
};

const MonitorRow = ({ row, batchId, onPlay, onChanged }: { row: PipelineRowStatus; batchId: string; onPlay: () => void; onChanged: () => void }) => {
    const notify = useToast();
    const [open, setOpen] = useState(false);
    const [retrying, setRetrying] = useState(false);
    const [log, setLog] = useState<RowLog | null | undefined>(null);
    const { label, tone } = rowStatus(row.status, row.current_step);
    const isVideo = row.type_publication === 'video';

    const toggleDetails = async () => {
        setOpen(!open);
        if (open) return;
        try {
            // Plusieurs lignes peuvent porter le même id_video : l'appariement se fait par row_id.
            setLog((await getPipelineLogs(batchId)).find(({ row_id: id }) => id === row.row_id));
        } catch (error) {
            setLog(undefined);
            notify(errorMessage(error, 'Les détails n’ont pas pu être chargés.'), 'error');
        }
    };

    const handleRetry = async () => {
        setRetrying(true);
        try {
            await retryPipelineRow(row.row_id);
            onChanged();
        } catch (error) {
            notify(errorMessage(error, 'Ce contenu n’a pas pu être relancé.'), 'error');
        } finally {
            setRetrying(false);
        }
    };

    const handleCopy = async () => {
        const copied = await copyText(row.message_linkedin ?? '');
        notify(copied ? 'Message copié.' : 'Le navigateur a refusé la copie. Sélectionnez le texte à la main.', copied ? 'success' : 'error');
    };

    return (
        <li className="px-5 py-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <PlatformIcon platform={row.plateforme_cible} className="h-5 w-5" />
                <div className="min-w-[8.5rem] flex-1">
                    <p className="truncate font-semibold text-gray-900">{row.id_video || 'Sans identifiant'}</p>
                    <p className="text-sm text-gray-500">
                        {isVideo ? 'Vidéo' : 'Message'} {platformLabel(row.plateforme_cible)}
                        {row.date_publication && `, prévu le ${formatPlannedDate(row.date_publication)}`}
                    </p>
                </div>
                <StatusPill tone={tone}>{label}</StatusPill>
                <div className="flex flex-wrap items-center gap-1">
                    {isVideo && (isPlayable(row.status) || row.video_url) && (
                        <Button size="sm" variant="secondary" onClick={onPlay}><Play className="h-4 w-4" aria-hidden="true" /> Voir</Button>
                    )}
                    {(row.status === 'SCHEDULED' || row.status === 'CANCELLED') && row.date_publication && (
                        <ScheduleButton
                            item={{ id: row.row_id, kind: 'row', title: row.id_video || 'Contenu', platform: row.plateforme_cible, date: row.date_publication, status: row.status }}
                            onChanged={onChanged}
                        />
                    )}
                    {isVideo && row.status === 'READY' && row.project_id && (
                        <Link to={`/projects/${row.project_id}/publication`} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-primary hover:bg-brand-50">
                            <Send className="h-3.5 w-3.5" aria-hidden="true" /> Publier
                        </Link>
                    )}
                    {row.published_url && (
                        <a href={row.published_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-primary hover:bg-brand-50">
                            Ouvrir <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                    )}
                    <button type="button" onClick={() => void toggleDetails()} aria-expanded={open} aria-label="Détails techniques" className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900">
                        <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
                    </button>
                </div>
            </div>
            {!isFinal(row.status) && row.status !== 'SCHEDULED' && (
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-gray-200" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={productionProgress(row.status)}>
                    <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${productionProgress(row.status)}%` }} />
                </div>
            )}
            {row.account_missing && (
                <Notice
                    tone="warning"
                    className="mt-3"
                    action={<Link to="/social" className="font-semibold underline underline-offset-2">Connecter un compte</Link>}
                >
                    Aucun compte {platformLabel(row.plateforme_cible)} n’est connecté. Sans connexion à l’heure prévue, l’envoi sera simulé et le contenu conservé.
                </Notice>
            )}
            {row.status === 'READY' && row.error_message && <Notice tone="warning" className="mt-3">{row.error_message}</Notice>}
            {row.status === 'FAILED' && (
                <Notice
                    tone="danger"
                    className="mt-3"
                    action={row.current_step !== 'review_generation' && (
                        <Button size="sm" variant="outline" onClick={() => void handleRetry()} loading={retrying}><RotateCcw className="h-4 w-4" aria-hidden="true" /> Réessayer</Button>
                    )}
                >
                    {row.error_message || 'Le serveur n’a pas donné de raison.'}
                </Notice>
            )}
            {!isVideo && row.message_linkedin && (
                <div className="mt-3 rounded-lg bg-gray-50 p-4">
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-800">{row.message_linkedin}</p>
                    <Button size="sm" variant="outline" className="mt-3" onClick={() => void handleCopy()}><Copy className="h-4 w-4" aria-hidden="true" /> Copier</Button>
                </div>
            )}
            {open && (
                <div className="mt-3 rounded-lg bg-gray-50 p-4">
                    {log === null ? <p className="text-sm text-gray-500" role="status">Chargement des détails</p> : <RowDetails log={log} />}
                </div>
            )}
        </li>
    );
};

const PipelineMonitor = ({ batchId }: { batchId: string }) => {
    const { rows, error, refresh } = useBatchRows(batchId);
    const notify = useToast();
    const [playing, setPlaying] = useState<PipelineRowStatus | null>(null);
    const [confirming, setConfirming] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const planned = rows?.filter(({ status }) => status === 'SCHEDULED').length ?? 0;

    const handleCancelAll = async () => {
        setCancelling(true);
        try {
            const cancelled = await cancelCampaign(batchId);
            notify(cancelled > 1 ? `${cancelled} envois annulés.` : cancelled ? 'Envoi annulé.' : 'Il n’y avait plus rien à annuler.');
            refresh();
        } catch (failure) {
            notify(errorMessage(failure, 'Les envois n’ont pas pu être annulés.'), 'error');
        } finally {
            setCancelling(false);
            setConfirming(false);
        }
    };

    const summary = useMemo(() => {
        const count = (test: (status: string, step: string | null) => boolean) => rows?.filter(({ status, current_step: step }) => test(status, step)).length ?? 0;
        const agree = (total: number, word: string) => (total > 1 ? `${word}s` : word);
        const parts: Array<[number, string]> = [
            [count((status) => !isFinal(status) && status !== 'SCHEDULED'), 'en cours'],
            [count((status, step) => status === 'SCHEDULED' && !isWaitingForDate(status, step)), 'à fabriquer'],
            [count(isWaitingForDate), 'en attente d’envoi'],
            [count((status) => status === 'READY'), 'prêt'],
            [count((status) => status === 'PUBLISHED'), 'publié'],
            [count((status) => status === 'FAILED'), 'en échec'],
            [count((status) => status === 'CANCELLED'), 'annulé'],
        ];
        return parts
            .filter(([total]) => total > 0)
            .map(([total, word]) => `${total} ${word.includes(' ') ? word : agree(total, word)}`)
            .join(', ');
    }, [rows]);

    return (
        <section className="panel">
            <div className="flex items-center justify-between gap-4 border-b border-gray-200 px-5 py-4">
                <h2 className="font-semibold text-gray-900">
                    {rows ? `${rows.length} contenu${rows.length > 1 ? 's' : ''}` : 'Contenus'}
                    {summary && <span className="ml-2 text-sm font-normal text-gray-500">{summary}</span>}
                </h2>
                <div className="flex flex-wrap justify-end gap-1">
                    {planned > 0 && <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}><CalendarX className="h-4 w-4" aria-hidden="true" /> Annuler les envois</Button>}
                    <Button size="sm" variant="ghost" onClick={refresh}><RefreshCw className="h-4 w-4" aria-hidden="true" /> Actualiser</Button>
                </div>
            </div>
            {error && <Notice tone="danger" className="m-5">{error}</Notice>}
            {!rows && !error && (
                <p className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Chargement du suivi</p>
            )}
            {rows?.length === 0 && <p className="py-16 text-center text-sm text-gray-500">Ce lot ne contient aucun contenu.</p>}
            {Boolean(rows?.length) && (
                <ul className="divide-y divide-gray-200">
                    {rows?.map((row) => <MonitorRow key={row.row_id} row={row} batchId={batchId} onPlay={() => setPlaying(row)} onChanged={refresh} />)}
                </ul>
            )}
            {confirming && (
                <ConfirmDialog
                    title={planned > 1 ? `Annuler les ${planned} envois programmés ?` : 'Annuler l’envoi programmé ?'}
                    description="Rien ne partira sur vos réseaux. Les contenus déjà fabriqués sont conservés, et vous pourrez les reprogrammer un par un."
                    confirmLabel="Annuler les envois"
                    cancelLabel="Garder"
                    loading={cancelling}
                    onConfirm={() => void handleCancelAll()}
                    onClose={() => setConfirming(false)}
                />
            )}
            {playing && (
                <VideoPlayer
                    src={getVideoStreamProxyUrl(playing.row_id)}
                    title={playing.id_video || 'Vidéo'}
                    fileName={`${playing.id_video || playing.row_id}.mp4`}
                    onClose={() => setPlaying(null)}
                />
            )}
        </section>
    );
};

export default PipelineMonitor;
