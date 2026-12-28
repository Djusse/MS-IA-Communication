/** Étape finale : texte, réseaux, date, puis envoi et suivi jusqu'à la confirmation. */
import { useCallback, useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getVideoSettings, type PublicationMode } from '../../../api/videoSettings';
import { getLegacyVideoStreamProxyUrl } from '../../../api/videos';
import type { ProjectState } from '../../../hooks/useProjectState';
import type { PublishVideoRequest } from '../../../types/social';
import Button from '../../Button';
import { Notice } from '../../ui/Notice';
import { useToast } from '../../ui/toastContext';
import ProjectStepLayout from '../ProjectStepLayout';
import CaptionEditor from './components/CaptionEditor';
import PlatformSelector from './components/PlatformSelector';
import PostList from './components/PostList';
import PublicationConfirmationModal from './components/PublicationConfirmationModal';
import SchedulePicker from './components/SchedulePicker';
import { usePostTracking } from './hooks/usePostTracking';
import { usePublicationDraft } from './hooks/usePublicationDraft';
import { usePublishAction } from './hooks/usePublishAction';
import { useSocialPlatforms } from './hooks/useSocialPlatforms';
import { getPlatformLimit, normalizePlatform } from './utils/platformLimits';
import { isInFlight } from './utils/postStatus';
import { formatSchedule, toDateInputValue, todayMidnight, tomorrowMidnight, validateSchedule, type ScheduleMode } from './utils/schedule';

interface PublicationManagerProps {
    state: ProjectState;
    /** Vidéo ou ligne de production choisie à l'étape précédente. */
    videoVersionId?: string;
    onFinish: () => void;
}

const PublicationManager = ({ state, videoVersionId, onFinish }: PublicationManagerProps) => {
    const notify = useToast();
    const draft = usePublicationDraft(state.projectId, videoVersionId);
    const target = normalizePlatform(state.platforms[0]) ?? draft.suggestedPlatform;
    const { platforms, error: platformsError, togglePlatform } = useSocialPlatforms(target);
    const { isPublishing, result, error: publishError, publish, reset } = usePublishAction();
    const { refresh: refreshDraft } = draft;
    const handleSettled = useCallback(() => void refreshDraft(), [refreshDraft]);
    const { posts, timedOut } = usePostTracking(result, draft.videoVersionId, handleSettled);

    const [mode, setMode] = useState<PublicationMode | null>(null);
    const [scheduleMode, setScheduleMode] = useState<ScheduleMode>('NOW');
    const [date, setDate] = useState(() => toDateInputValue(tomorrowMidnight()));
    const [time, setTime] = useState('12:00');
    const [pending, setPending] = useState<PublishVideoRequest | null>(null);

    useEffect(() => {
        getVideoSettings()
            .then(({ publication_mode: value }) => setMode(value || 'SIMULATION'))
            // Dans le doute, rien ne part vraiment.
            .catch(() => setMode('SIMULATION'));
    }, []);

    const isMessage = draft.isLinkedInMessage;
    // Une vidéo de qualité Test ne part jamais, quel que soit le réglage d'envoi.
    const isTestVideo = Boolean(draft.draft?.simulation_only);
    const isReal = mode === 'REAL_ALLOWED' && !isTestVideo;
    const selected = platforms?.filter(({ enabled }) => enabled) ?? [];
    const schedule = validateSchedule(scheduleMode, date, time);
    const isImmediate = scheduleMode === 'NOW' || schedule.immediate === true;
    const when = isImmediate || !schedule.scheduledAt ? 'Maintenant' : formatSchedule(schedule.scheduledAt);
    // Le titre n'existe que sur YouTube : ses limites s'appliquent dès qu'il est coché.
    const limit = getPlatformLimit(selected.find(({ id }) => id === 'youtube')?.id ?? selected[0]?.id ?? target);
    const isTracking = posts.some(({ status }) => isInFlight(status)) && !timedOut;

    const send = async (request: PublishVideoRequest) => {
        setPending(null);
        reset();
        const response = await publish(request);
        if (response?.success) await refreshDraft();
    };

    const handlePublish = () => {
        if (!draft.videoVersionId) {
            notify('Aucune vidéo n’est rattachée à ce projet.', 'error');
            return;
        }
        const request: PublishVideoRequest = {
            video_version_id: draft.videoVersionId,
            platforms: selected.map(({ id }) => id),
            title: draft.title || draft.caption || state.projectName,
            description: [draft.caption, draft.hashtags].filter(Boolean).join('\n\n'),
            publication_mode: isReal ? 'REAL' : 'SIMULATION',
            real_publication_confirmed: isReal,
            privacy_level: 'public',
            schedule_mode: isImmediate ? 'NOW' : 'LATER',
            // Une date déjà passée part tout de suite : aucune date n'est transmise.
            ...(!isImmediate && schedule.scheduledAt ? { scheduled_at: schedule.scheduledAt } : {}),
        };
        if (isReal) setPending(request);
        else void send(request);
    };

    const handleGenerate = async () => {
        if (await draft.generateCaption(selected[0]?.id ?? target ?? 'tiktok')) notify('Texte rédigé. Relisez-le avant de publier.');
    };

    const publishLabel = isReal ? (isImmediate ? 'Publier' : 'Planifier') : 'Simuler la publication';

    return (
        <ProjectStepLayout
            state={state}
            current="publication"
            description={isMessage ? 'Relisez le message, copiez-le et publiez-le sur votre page.' : 'Relisez le texte, choisissez les comptes, puis publiez.'}
            actionHint={!isMessage && !selected.length && platforms ? 'Choisissez au moins un réseau connecté.' : undefined}
            action={isMessage ? <Button onClick={onFinish}>Terminer</Button> : (
                <div className="flex gap-2">
                    {posts.length > 0 && <Button variant="outline" onClick={onFinish}>Terminer</Button>}
                    <Button
                        onClick={handlePublish}
                        loading={isPublishing}
                        loadingText={isImmediate ? 'Envoi en cours…' : 'Planification…'}
                        disabled={draft.loading || !mode || !selected.length || !schedule.valid || isTracking}
                    >
                        <Send className="h-4 w-4" aria-hidden="true" /> {publishLabel}
                    </Button>
                </div>
            )}
        >
            {!isMessage && isTestVideo && (
                <Notice tone="warning" className="mb-6" title="Vidéo de qualité Test : la publication sera simulée" action={<Link to="/settings?tab=quality" className="font-semibold underline underline-offset-2">Changer la qualité</Link>}>
                    Les réseaux refusent les vidéos de cette qualité, rien ne partira. Pour publier, choisissez une autre qualité, puis refaites la vidéo à l’étape précédente.
                </Notice>
            )}
            {!isMessage && !isTestVideo && mode === 'SIMULATION' && (
                <Notice tone="info" className="mb-6" title="L’envoi est désactivé" action={<Link to="/settings?tab=publication" className="font-semibold underline underline-offset-2">Activer l’envoi</Link>}>
                    Votre vidéo reste ici. Vous pouvez simuler la publication, rien ne partira vers vos réseaux.
                </Notice>
            )}
            {(draft.error || platformsError) && <Notice tone="danger" className="mb-6">{draft.error || platformsError}</Notice>}
            {publishError && <Notice tone="danger" className="mb-6" title="La publication n’est pas partie">{publishError}</Notice>}
            {posts.length > 0 && (
                <section className="panel mb-6 px-5 pt-5 sm:px-6" role="status">
                    <h2 className="font-semibold text-gray-900">
                        {result?.publication_mode === 'SIMULATION' ? 'Simulation réussie, rien n’a été publié' : isTracking ? 'Envoi accepté, confirmation en attente' : 'Résultat de l’envoi'}
                    </h2>
                    {isTracking && <p className="mt-1 text-sm text-gray-500">Inutile de recommencer. Vous pouvez quitter cette page, l’envoi continue.</p>}
                    {timedOut && <p className="mt-1 text-sm text-amber-700">Toujours pas de confirmation après dix minutes. L’état final apparaîtra dans le suivi des médias.</p>}
                    <div className="mt-2"><PostList posts={posts} /></div>
                </section>
            )}

            {draft.loading ? (
                <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]" role="status" aria-label="Chargement">
                    <div className="h-96 animate-pulse rounded-xl bg-gray-200" />
                    <div className="h-96 animate-pulse rounded-xl bg-gray-200" />
                </div>
            ) : (
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
                    <CaptionEditor
                        caption={draft.caption}
                        hashtags={draft.hashtags}
                        title={draft.title}
                        onCaptionChange={draft.setCaption}
                        onHashtagsChange={draft.setHashtags}
                        onTitleChange={draft.setTitle}
                        limit={limit}
                        isGenerating={draft.isGeneratingCaption}
                        onGenerate={!isMessage && draft.videoVersionId ? () => void handleGenerate() : undefined}
                        disabled={isPublishing}
                    />
                    <div className="space-y-6">
                        {!isMessage && (
                            <>
                                <PlatformSelector platforms={platforms} onToggle={togglePlatform} disabled={isPublishing} />
                                <SchedulePicker
                                    mode={scheduleMode}
                                    onModeChange={setScheduleMode}
                                    date={date}
                                    time={time}
                                    onDateChange={setDate}
                                    onTimeChange={setTime}
                                    minDate={toDateInputValue(todayMidnight())}
                                    validation={schedule}
                                    disabled={isPublishing}
                                />
                            </>
                        )}
                        {!isMessage && state.videoVersionId && (
                            <video src={getLegacyVideoStreamProxyUrl(state.videoVersionId)} controls playsInline preload="metadata" className="mx-auto max-h-80 max-w-full rounded-xl bg-black" />
                        )}
                        {draft.history.length > 0 && (
                            <section className="panel px-5 pt-5 sm:px-6">
                                <h2 className="font-semibold text-gray-900">Déjà publié</h2>
                                <div className="mt-1"><PostList posts={draft.history.map((item) => ({ ...item, error: item.error_message }))} /></div>
                            </section>
                        )}
                    </div>
                </div>
            )}

            {pending && (
                <PublicationConfirmationModal platforms={selected} when={when} onCancel={() => setPending(null)} onConfirm={() => void send(pending)} />
            )}
        </ProjectStepLayout>
    );
};

export default PublicationManager;
