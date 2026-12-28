/** Bilan d'un projet : ce qui a été produit, où cela a été envoyé et avec quel résultat. */
import { useEffect, useState } from 'react';
import { Copy, Download, Loader2 } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { getVideoStreamProxyUrl } from '../api/pipeline';
import { getProject, type ProjectDetails } from '../api/projects';
import { getProjectPosts, type ProjectPost } from '../api/publications';
import { getScript } from '../api/scripts';
import { getLegacyVideoStreamProxyUrl } from '../api/videos';
import Button from '../components/Button';
import PostList from '../components/project/Publication/components/PostList';
import { postStatus } from '../components/project/Publication/utils/postStatus';
import type { Scene } from '../components/project/ScriptEditor/SceneCard';
import { Notice } from '../components/ui/Notice';
import { PageHeader } from '../components/ui/PageHeader';
import { useToast } from '../components/ui/toastContext';
import { copyText } from '../utils/clipboard';
import { downloadUrl } from '../utils/download';
import { errorMessage } from '../utils/errors';

/** Phrase de bilan, déduite des envois et non d'un message de réussite fixe. */
const outcome = (posts: ProjectPost[]): string => {
    const has = (label: string) => posts.some(({ status }) => postStatus(status).label === label);
    if (has('Publiée')) return 'Ce projet est en ligne.';
    if (has('Planifiée')) return 'La publication est planifiée.';
    if (has('En cours d’envoi') || has('En attente')) return 'L’envoi est en cours.';
    if (has('Simulée')) return 'La publication a été simulée. Rien n’a été envoyé aux réseaux.';
    return posts.length ? 'La publication n’a pas abouti.' : 'Ce projet n’a pas encore été publié.';
};

const videoSource = (project: ProjectDetails): string | null => {
    const latest = [...(project.video_versions ?? [])]
        .filter(({ id, video_url: url }) => id !== undefined && url)
        .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))[0];
    if (latest?.id !== undefined) return getLegacyVideoStreamProxyUrl(latest.id);
    return project.pipeline_row_id && project.video_url ? getVideoStreamProxyUrl(project.pipeline_row_id) : null;
};

const ProjectSummary = () => {
    const { projectId = '' } = useParams<{ projectId: string }>();
    const notify = useToast();
    const [project, setProject] = useState<ProjectDetails | null>(null);
    const [posts, setPosts] = useState<ProjectPost[]>([]);
    const [scenes, setScenes] = useState<Scene[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [downloading, setDownloading] = useState(false);
    const [videoMissing, setVideoMissing] = useState(false);

    useEffect(() => {
        // Le script et les envois peuvent manquer sans empêcher d'afficher le projet.
        Promise.all([
            getProject(projectId) as Promise<ProjectDetails>,
            getProjectPosts(projectId).catch(() => []),
            getScript(projectId).catch(() => []),
        ]).then(([loadedProject, loadedPosts, loadedScenes]) => {
            setProject(loadedProject);
            setPosts(loadedPosts);
            setScenes(loadedScenes);
        }).catch((failure) => setError(errorMessage(failure, 'Le projet n’a pas pu être chargé.')));
    }, [projectId]);

    if (error) return <div className="mx-auto max-w-6xl"><PageHeader back={{ to: '/dashboard', label: 'Tableau de bord' }} title="Résumé du projet" /><Notice tone="danger">{error}</Notice></div>;
    if (!project) return <p role="status" className="flex items-center justify-center gap-2 py-32 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Chargement</p>;

    const isMessage = project.publication_type === 'message_linkedin';
    const videoUrl = isMessage ? null : videoSource(project);
    const message = posts.find(({ description }) => description)?.description || project.script;

    const download = async () => {
        if (!videoUrl) return;
        setDownloading(true);
        try {
            await downloadUrl(videoUrl, `${project.name}.mp4`);
        } catch {
            notify('La vidéo n’a pas pu être téléchargée.', 'error');
        } finally {
            setDownloading(false);
        }
    };

    const copy = async () => {
        if (message && await copyText(message)) notify('Message copié.');
        else notify('Le message n’a pas pu être copié.', 'error');
    };

    return (
        <div className="mx-auto max-w-6xl">
            <PageHeader
                back={{ to: '/dashboard', label: 'Tableau de bord' }}
                title={project.name}
                description={outcome(posts)}
                actions={(
                    <Link to={`/projects/${projectId}/publication`} className="inline-flex min-h-10 items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-hover">
                        {posts.length ? 'Publier à nouveau' : 'Publier'}
                    </Link>
                )}
            />
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <div className="space-y-6">
                    {isMessage ? (
                        <section className="panel p-5 sm:p-6">
                            <div className="mb-4 flex items-center justify-between gap-4">
                                <h2 className="text-lg font-semibold text-gray-900">Message</h2>
                                <Button variant="outline" size="sm" onClick={() => void copy()} disabled={!message}><Copy className="h-4 w-4" aria-hidden="true" /> Copier</Button>
                            </div>
                            <p className="max-w-prose whitespace-pre-wrap leading-relaxed text-gray-800">{message || 'Le message n’est pas disponible.'}</p>
                        </section>
                    ) : (
                        <>
                            <div className="flex justify-center rounded-xl bg-ink p-4 sm:p-6">
                                {videoUrl && !videoMissing
                                    ? <video src={videoUrl} controls playsInline className="max-h-[60vh] max-w-full rounded-lg bg-black" onError={() => setVideoMissing(true)} />
                                    : <p className="py-20 text-center text-sm text-gray-300">{videoUrl ? 'Le fichier vidéo est introuvable.' : 'Aucune vidéo pour ce projet.'}</p>}
                            </div>
                            {scenes.length > 0 && (
                                <section className="panel p-5 sm:p-6">
                                    <h2 className="text-lg font-semibold text-gray-900">Script</h2>
                                    <ol className="mt-4 space-y-5">
                                        {scenes.map((scene, index) => (
                                            <li key={scene.id ?? index} className="max-w-prose">
                                                <h3 className="text-sm font-semibold text-gray-900">{scene.title || `Scène ${index + 1}`}</h3>
                                                <p className="mt-1 leading-relaxed text-gray-700">{scene.narration}</p>
                                            </li>
                                        ))}
                                    </ol>
                                </section>
                            )}
                        </>
                    )}
                </div>
                <aside className="space-y-6">
                    <section className="panel p-5">
                        <h2 className="font-semibold text-gray-900">Publications</h2>
                        {posts.length ? <PostList posts={posts.slice(0, 5)} /> : <p className="mt-2 text-sm text-gray-500">Aucun envoi pour l’instant.</p>}
                        {posts.length > 5 && <Link to={`/projects/${projectId}/publications`} className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline">Voir les {posts.length} envois</Link>}
                    </section>
                    {videoUrl && !videoMissing && <Button variant="outline" fullWidth onClick={() => void download()} loading={downloading}><Download className="h-4 w-4" aria-hidden="true" /> Télécharger la vidéo</Button>}
                </aside>
            </div>
        </div>
    );
};

export default ProjectSummary;
