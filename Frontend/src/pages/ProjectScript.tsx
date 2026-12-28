/** Étape 3 : relire et corriger le script, comparer les propositions, valider. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, FileText, Loader2, Sparkles } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { generateProjectScript, getProject } from '../api/projects';
import {
    deleteScene, getScript, getScriptHistory, regenerateScript, updateScene, validateScript, type ScriptHistoryItem,
} from '../api/scripts';
import Button from '../components/Button';
import ProjectStepLayout from '../components/project/ProjectStepLayout';
import SceneCard, { type SaveState, type Scene } from '../components/project/ScriptEditor/SceneCard';
import { getVideoFormatForPlatform } from '../components/project/VideoPreview/platform';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/toastContext';
import { canNavigateTo, useProjectState } from '../hooks/useProjectState';
import { errorMessage } from '../utils/errors';
import { normalizeCategory } from '../utils/projectOptions';

const newest = (versions: ScriptHistoryItem[]): ScriptHistoryItem | undefined => versions[versions.length - 1];

const ProjectScript = () => {
    const { projectId = '' } = useParams<{ projectId: string }>();
    const [searchParams] = useSearchParams();
    const requestedVersion = searchParams.get('versionId');
    const navigate = useNavigate();
    const notify = useToast();
    const { state, refresh } = useProjectState(projectId);

    const [versions, setVersions] = useState<ScriptHistoryItem[] | null>(null);
    const [versionId, setVersionId] = useState<string | null>(null);
    const [scenes, setScenes] = useState<Scene[] | null>(null);
    const [saveStates, setSaveStates] = useState<Record<string, SaveState>>({});
    const [deletingIndex, setDeletingIndex] = useState<number | null>(null);
    const [generating, setGenerating] = useState(false);
    const [validating, setValidating] = useState(false);
    const [rewriteOpen, setRewriteOpen] = useState(false);

    const current = versions?.find(({ id }) => id === versionId);
    const isValidated = current?.status === 'validated';
    const isSaving = Object.values(saveStates).includes('saving');
    const hasUnsaved = Object.values(saveStates).includes('error');

    const loadVersions = useCallback(async (): Promise<ScriptHistoryItem[]> => {
        const sorted = [...await getScriptHistory(projectId)].sort((a, b) => a.version - b.version);
        setVersions(sorted);
        return sorted;
    }, [projectId]);

    const openVersion = useCallback(async (id: string) => {
        setVersionId(id);
        setScenes(null);
        setSaveStates({});
        setScenes(await getScript(projectId, id));
    }, [projectId]);

    useEffect(() => {
        if (!projectId) return;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- l'état change après la réponse réseau
        loadVersions()
            .then((sorted) => {
                const target = sorted.find(({ id }) => id === requestedVersion) ?? newest(sorted);
                return target ? openVersion(target.id) : undefined;
            })
            .catch((error) => {
                setVersions([]);
                notify(errorMessage(error, 'Le script n’a pas pu être chargé.'), 'error');
            });
    }, [projectId, requestedVersion, loadVersions, openVersion, notify]);

    useEffect(() => {
        if (!state.isLoading && !state.error && !canNavigateTo('script', state)) {
            navigate(`/projects/${projectId}/ingestion`, { replace: true });
        }
    }, [state, projectId, navigate]);

    const handleUpdate = async (sceneId: string, updates: Partial<Scene>) => {
        const scene = scenes?.find(({ id }) => id === sceneId);
        if (!scene || !versionId) return;
        const updated = { ...scene, ...updates };
        setScenes((list) => list?.map((item) => (item.id === sceneId ? updated : item)) ?? null);
        setSaveStates((states) => ({ ...states, [sceneId]: 'saving' }));
        try {
            await updateScene(projectId, scene.index, updated, versionId);
            setSaveStates((states) => ({ ...states, [sceneId]: 'saved' }));
            if (isValidated) {
                // Le serveur ne modifie jamais une version validée : il en crée une nouvelle.
                // Il faut la suivre, sinon la vidéo partirait de l'ancien texte.
                const latest = newest(await loadVersions());
                if (latest) setVersionId(latest.id);
                notify('Le script validé est conservé, votre modification crée une nouvelle proposition.', 'info');
            }
        } catch (error) {
            setSaveStates((states) => ({ ...states, [sceneId]: 'error' }));
            notify(errorMessage(error, 'La modification n’a pas été enregistrée.'), 'error');
        }
    };

    const handleDelete = async (index: number) => {
        if (!versionId) return;
        setDeletingIndex(index);
        try {
            const remaining = await deleteScene(projectId, index, versionId);
            const latest = newest(await loadVersions());
            if (isValidated && latest) setVersionId(latest.id);
            setScenes(remaining);
        } catch (error) {
            notify(errorMessage(error, 'La scène n’a pas pu être supprimée.'), 'error');
        } finally {
            setDeletingIndex(null);
        }
    };

    /** Première rédaction, ou nouvelle proposition si un script existe déjà. */
    const generate = async (instructions?: string) => {
        setGenerating(true);
        try {
            if (versions?.length) {
                await regenerateScript(projectId, instructions);
            } else {
                const project = await getProject(projectId);
                await generateProjectScript(projectId, {
                    platforms: project.platforms,
                    format: getVideoFormatForPlatform(project.platforms?.[0]),
                    style: 'dynamic',
                    objective: 'product_presentation',
                    category: normalizeCategory(project.generation_params?.category),
                });
            }
            const latest = newest(await loadVersions());
            if (latest) await openVersion(latest.id);
            await refresh();
            setRewriteOpen(false);
        } catch (error) {
            notify(errorMessage(error, 'Le script n’a pas pu être rédigé.'), 'error');
        } finally {
            setGenerating(false);
        }
    };

    const handleRewrite = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const notes = String(new FormData(event.currentTarget).get('notes') ?? '').trim();
        void generate(notes || undefined);
    };

    const handleContinue = async () => {
        if (!versionId) return;
        setValidating(true);
        try {
            if (!isValidated) await validateScript(projectId, versionId);
            navigate(`/projects/${projectId}/video?versionId=${encodeURIComponent(versionId)}`);
        } catch (error) {
            notify(errorMessage(error, 'Le script n’a pas pu être validé.'), 'error');
            setValidating(false);
        }
    };

    const hasScript = Boolean(scenes?.length);

    return (
        <ProjectStepLayout
            state={state}
            current="script"
            description="Relisez à voix haute : c’est exactement ce que dira la voix off."
            actionHint={hasUnsaved ? 'Une modification n’a pas été enregistrée.' : undefined}
            action={hasScript && (
                <Button onClick={() => void handleContinue()} loading={validating} disabled={generating || isSaving || hasUnsaved}>
                    {isValidated ? 'Continuer vers la vidéo' : 'Valider le script'} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
            )}
        >
            {versions !== null && versions.length === 0 ? (
                <div className="panel">
                    <EmptyState
                        icon={FileText}
                        title="Le script n’est pas encore rédigé"
                        description="L’IA va l’écrire à partir de vos sources et des termes validés."
                        action={(
                            <Button onClick={() => void generate()} loading={generating} loadingText="Rédaction en cours…">
                                <Sparkles className="h-4 w-4" aria-hidden="true" /> Rédiger le script
                            </Button>
                        )}
                    />
                </div>
            ) : (
                <>
                    {versions && (
                        <div className="mb-4 flex flex-wrap items-center gap-3">
                            {versions.length > 1 && (
                                <select
                                    aria-label="Proposition affichée"
                                    value={versionId ?? ''}
                                    onChange={(event) => void openVersion(event.target.value)
                                        .catch((error) => notify(errorMessage(error, 'Cette proposition n’a pas pu être ouverte.'), 'error'))}
                                    disabled={generating || isSaving}
                                    className="field w-auto min-w-[14rem]"
                                >
                                    {versions.map((version, index) => (
                                        <option key={version.id} value={version.id}>
                                            Proposition {index + 1}{version.status === 'validated' ? ' (validée)' : ''}
                                        </option>
                                    ))}
                                </select>
                            )}
                            <StatusPill tone={isValidated ? 'success' : 'warning'}>{isValidated ? 'Validé' : 'À relire'}</StatusPill>
                            <Button variant="outline" className="ml-auto" onClick={() => setRewriteOpen(true)} disabled={generating || isSaving}>
                                <Sparkles className="h-4 w-4" aria-hidden="true" /> Autre proposition
                            </Button>
                        </div>
                    )}
                    {scenes === null ? (
                        <p className="panel flex items-center justify-center gap-2 py-16 text-sm text-gray-500" role="status">
                            <Loader2 className="h-4 w-4 animate-spin" /> Chargement du script
                        </p>
                    ) : hasScript ? (
                        <ol className="space-y-4">
                            {scenes.map((scene, index) => (
                                <SceneCard
                                    key={`${scene.id}-${scenes.length}`}
                                    scene={scene}
                                    position={index + 1}
                                    saveState={saveStates[scene.id]}
                                    isDeleting={deletingIndex === scene.index}
                                    onUpdate={(id, updates) => void handleUpdate(id, updates)}
                                    onDelete={scenes.length > 1 ? (sceneIndex) => void handleDelete(sceneIndex) : undefined}
                                />
                            ))}
                        </ol>
                    ) : (
                        <p className="panel px-5 py-12 text-center text-sm text-gray-500">Cette proposition ne contient aucune scène lisible. Demandez-en une autre.</p>
                    )}
                </>
            )}

            {rewriteOpen && (
                <Modal
                    title="Demander une autre proposition"
                    description="La proposition actuelle est conservée. Vous pourrez comparer et choisir."
                    onClose={() => setRewriteOpen(false)}
                    locked={generating}
                    footer={(
                        <>
                            <Button variant="outline" onClick={() => setRewriteOpen(false)} disabled={generating}>Annuler</Button>
                            <Button type="submit" form="rewrite-script" loading={generating} loadingText="Rédaction en cours…">Rédiger</Button>
                        </>
                    )}
                >
                    <form id="rewrite-script" onSubmit={handleRewrite}>
                        <label htmlFor="rewrite-notes" className="field-label">
                            Que faut-il changer ? <span className="font-normal text-gray-500">(facultatif)</span>
                        </label>
                        <textarea id="rewrite-notes" name="notes" rows={4} className="field resize-y" placeholder="Plus court, plus direct, insister sur le prix…" />
                    </form>
                </Modal>
            )}
        </ProjectStepLayout>
    );
};

export default ProjectScript;
