/** Étape 4 : fabriquer la vidéo, la regarder, la refaire si besoin. */
import { useEffect, useState } from 'react';
import { ArrowRight, Check, Download, Film, Loader2, RotateCcw } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getVideoStreamProxyUrl } from '../api/pipeline';
import { getProject } from '../api/projects';
import { getLegacyVideoStreamProxyUrl } from '../api/videos';
import Button from '../components/Button';
import { isFinal, isPlayable, rowStatus } from '../components/pipeline/rowStatus';
import { useBatchRows } from '../components/pipeline/useBatchRows';
import ProjectStepLayout from '../components/project/ProjectStepLayout';
import { launchVideo } from '../components/project/VideoPreview/launchVideo';
import { getPlatformFormat } from '../components/project/VideoPreview/platform';
import { EmptyState } from '../components/ui/EmptyState';
import { ConfirmDialog } from '../components/ui/Modal';
import { Notice } from '../components/ui/Notice';
import { platformLabel } from '../components/ui/PlatformIcon';
import { TestQualityNotice } from '../components/ui/TestQualityNotice';
import { useToast } from '../components/ui/toastContext';
import { canNavigateTo, useProjectState } from '../hooks/useProjectState';
import { downloadUrl } from '../utils/download';
import { errorMessage } from '../utils/errors';

const PRODUCTION_STEPS = [
    { label: 'Préparation', statuses: ['PENDING', 'ROUTING', 'GENERATING'] },
    { label: 'Voix off', statuses: ['TTS'] },
    { label: 'Sous-titres', statuses: ['SRT'] },
    { label: 'Montage des images', statuses: ['COMPOSING'] },
];

const ProductionSteps = ({ status }: { status: string }) => {
    const active = Math.max(0, PRODUCTION_STEPS.findIndex(({ statuses }) => statuses.includes(status)));
    return (
        <div className="panel px-6 py-10 sm:px-10" role="status">
            <h2 className="text-lg font-semibold text-gray-900">Votre vidéo est en fabrication</h2>
            <p className="mt-1 text-sm text-gray-500">Comptez quelques minutes. Vous pouvez quitter cette page, la fabrication continue.</p>
            <ol className="mt-8 space-y-4">
                {PRODUCTION_STEPS.map(({ label }, index) => (
                    <li key={label} className={`flex items-center gap-3 text-sm ${index === active ? 'font-semibold text-gray-900' : 'text-gray-500'}`}>
                        <span className={`flex h-7 w-7 items-center justify-center rounded-full ${index < active ? 'bg-emerald-100 text-emerald-800' : index === active ? 'bg-brand-50 text-primary' : 'bg-gray-100'}`}>
                            {index < active && <Check className="h-4 w-4" aria-hidden="true" />}
                            {index === active && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                            {index > active && index + 1}
                        </span>
                        {label}
                    </li>
                ))}
            </ol>
        </div>
    );
};

const ProjectVideo = () => {
    const { projectId = '' } = useParams<{ projectId: string }>();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const notify = useToast();
    const { state, refresh } = useProjectState(projectId);
    const storageKey = `pipeline_batch_${projectId}`;

    const [batchId, setBatchId] = useState<string | null>(() => localStorage.getItem(storageKey));
    const [launching, setLaunching] = useState(false);
    const [confirmRemake, setConfirmRemake] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [playbackFailed, setPlaybackFailed] = useState(false);

    const { rows, error: trackingError } = useBatchRows(batchId);
    const row = rows?.find(({ type_publication: type }) => type === 'video');
    const isProducing = Boolean(row && !isFinal(row.status));
    const rowIsPlayable = Boolean(row && isPlayable(row.status));
    const hasSavedVideo = Boolean(state.videoVersionId && isPlayable(state.videoStatus ?? ''));

    const videoUrl = rowIsPlayable && row
        ? getVideoStreamProxyUrl(row.row_id)
        : hasSavedVideo && state.videoVersionId ? getLegacyVideoStreamProxyUrl(state.videoVersionId) : null;
    const platform = state.platforms[0];
    const format = getPlatformFormat(platform);
    const isLoading = state.isLoading || Boolean(batchId && !rows && !trackingError);

    useEffect(() => {
        if (state.isLoading || state.error) return;
        if (state.publicationType === 'message_linkedin') navigate(`/projects/${projectId}/terms`, { replace: true });
        else if (!canNavigateTo('video', state)) navigate(`/projects/${projectId}/script`, { replace: true });
    }, [state, projectId, navigate]);

    // La vidéo terminée vient d'être rattachée au projet : l'étape suivante doit s'ouvrir.
    useEffect(() => {
        if (rowIsPlayable && !state.isLoading && !hasSavedVideo) void refresh();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule relecture, à la fin de la fabrication
    }, [rowIsPlayable]);

    const handleLaunch = async () => {
        setLaunching(true);
        try {
            const project = await getProject(projectId);
            const id = await launchVideo(project, searchParams.get('versionId') ?? state.scriptVersionId);
            localStorage.setItem(storageKey, id);
            setBatchId(id);
            setPlaybackFailed(false);
            setConfirmRemake(false);
        } catch (error) {
            notify(errorMessage(error, 'La fabrication n’a pas pu démarrer.'), 'error');
        } finally {
            setLaunching(false);
        }
    };

    const handleDownload = async () => {
        if (!videoUrl) return;
        setDownloading(true);
        try {
            await downloadUrl(videoUrl, `${state.projectName || 'video'}.mp4`);
        } catch {
            notify('La vidéo n’a pas pu être téléchargée.', 'error');
        } finally {
            setDownloading(false);
        }
    };

    return (
        <ProjectStepLayout
            state={state}
            current="video"
            description="Regardez la vidéo en entier avant de passer à la publication."
            action={videoUrl && !isProducing && (
                <Button onClick={() => navigate(`/projects/${projectId}/publication${rowIsPlayable && row ? `?rowId=${row.row_id}` : ''}`)}>
                    Continuer vers la publication <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
            )}
        >
            {!isLoading && !isProducing && !videoUrl && <TestQualityNotice className="mb-4" />}
            {trackingError && <Notice tone="danger" className="mb-4">{trackingError}</Notice>}
            {row?.status === 'FAILED' && (
                <Notice
                    tone="danger"
                    className="mb-4"
                    title="La fabrication a échoué"
                    action={<Button size="sm" variant="outline" onClick={() => void handleLaunch()} loading={launching}>Réessayer</Button>}
                >
                    {row.error_message || 'Le serveur n’a pas donné de raison.'}
                </Notice>
            )}

            {isLoading ? (
                <p className="panel flex items-center justify-center gap-2 py-24 text-sm text-gray-500" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Chargement de la vidéo</p>
            ) : isProducing && row ? (
                row.status === 'PUBLISHING' ? <Notice>{rowStatus(row.status).label} en cours.</Notice> : <ProductionSteps status={row.status} />
            ) : videoUrl ? (
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
                    <div className="flex justify-center rounded-xl bg-ink p-4 sm:p-6">
                        {playbackFailed ? (
                            <p className="py-24 text-center text-sm text-gray-300">Le fichier vidéo est introuvable. Vous pouvez refaire la vidéo.</p>
                        ) : (
                            <video key={videoUrl} src={videoUrl} controls playsInline className="max-h-[68vh] max-w-full rounded-lg bg-black" onError={() => setPlaybackFailed(true)} />
                        )}
                    </div>
                    <div className="panel p-5">
                        <h2 className="font-semibold text-gray-900">Vidéo prête</h2>
                        <dl className="mt-4 space-y-3 text-sm">
                            <div className="flex justify-between gap-4"><dt className="text-gray-500">Réseau</dt><dd className="font-medium text-gray-900">{platform ? platformLabel(platform) : ''}</dd></div>
                            <div className="flex justify-between gap-4"><dt className="text-gray-500">Format</dt><dd className="font-medium text-gray-900">{format.ratio}</dd></div>
                        </dl>
                        <div className="mt-6 space-y-2">
                            <Button variant="outline" fullWidth onClick={() => void handleDownload()} loading={downloading} disabled={playbackFailed}>
                                <Download className="h-4 w-4" aria-hidden="true" /> Télécharger
                            </Button>
                            <Button variant="ghost" fullWidth onClick={() => setConfirmRemake(true)}>
                                <RotateCcw className="h-4 w-4" aria-hidden="true" /> Refaire la vidéo
                            </Button>
                        </div>
                    </div>
                </div>
            ) : row?.status !== 'FAILED' && (
                <div className="panel">
                    <EmptyState
                        icon={Film}
                        title="Tout est prêt pour fabriquer la vidéo"
                        description={`Voix off, sous-titres, logo et images seront assemblés au format ${format.ratio}${platform ? ` pour ${platformLabel(platform)}` : ''}.`}
                        action={<Button onClick={() => void handleLaunch()} loading={launching} loadingText="Lancement en cours…">Fabriquer la vidéo</Button>}
                    />
                </div>
            )}

            {confirmRemake && (
                <ConfirmDialog
                    title="Refaire la vidéo ?"
                    description="Une nouvelle version sera fabriquée avec le script validé et votre identité visuelle actuelle. L’ancienne reste dans l’historique."
                    confirmLabel="Refaire la vidéo"
                    danger={false}
                    loading={launching}
                    onConfirm={() => void handleLaunch()}
                    onClose={() => setConfirmRemake(false)}
                >
                    <TestQualityNotice />
                </ConfirmDialog>
            )}
        </ProjectStepLayout>
    );
};

export default ProjectVideo;
