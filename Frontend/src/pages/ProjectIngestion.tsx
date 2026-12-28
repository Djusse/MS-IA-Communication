/** Étape 1 : type d'offre et sources (fichiers, liens, idées). */
import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { ArrowRight, FileText, Lightbulb, Link2, Loader2, Trash2, Upload } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { upsertGenerationParams } from '../api/generationParams';
import { getProject } from '../api/projects';
import {
    createSourceDocument, deleteSourceDocument, getProjectSources, uploadSourceFile, type SourceDocument,
} from '../api/sources';
import Button from '../components/Button';
import ProjectStepLayout from '../components/project/ProjectStepLayout';
import { getVideoFormatForPlatform } from '../components/project/VideoPreview/platform';
import { useToast } from '../components/ui/toastContext';
import { useProjectState } from '../hooks/useProjectState';
import { errorMessage } from '../utils/errors';
import { normalizeCategory, OFFER_CATEGORIES } from '../utils/projectOptions';

const ACCEPTED = ['pdf', 'docx', 'pptx'];
type SourceTab = 'file' | 'link' | 'idea';

const TABS: Array<{ id: SourceTab; label: string; icon: typeof Upload }> = [
    { id: 'file', label: 'Fichiers', icon: Upload },
    { id: 'link', label: 'Lien web', icon: Link2 },
    { id: 'idea', label: 'Idée', icon: Lightbulb },
];

const ProjectIngestion = () => {
    const { projectId = '' } = useParams<{ projectId: string }>();
    const navigate = useNavigate();
    const notify = useToast();
    const { state } = useProjectState(projectId);

    const [category, setCategory] = useState('LOGICIEL');
    const [sources, setSources] = useState<SourceDocument[] | null>(null);
    const [tab, setTab] = useState<SourceTab>('file');
    const [text, setText] = useState('');
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [adding, setAdding] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [saving, setSaving] = useState(false);
    const fileInput = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!projectId) return;
        getProject(projectId)
            .then(({ generation_params: params }) => {
                if (params?.category) setCategory(normalizeCategory(params.category));
            })
            .catch((error) => notify(errorMessage(error, 'Projet introuvable.'), 'error'));
        getProjectSources(projectId)
            .then(setSources)
            .catch((error) => {
                setSources([]);
                notify(errorMessage(error, 'Les sources n’ont pas pu être chargées.'), 'error');
            });
    }, [projectId, notify]);

    const uploadFiles = useCallback(async (files: File[]) => {
        const valid = files.filter((file) => ACCEPTED.includes(file.name.split('.').pop()?.toLowerCase() ?? ''));
        if (valid.length < files.length) notify('Seuls les fichiers PDF, DOCX et PPTX sont acceptés.', 'error');
        if (valid.length === 0) return;
        setProgress({ done: 0, total: valid.length });
        for (const [index, file] of valid.entries()) {
            try {
                const source = await uploadSourceFile(projectId, file);
                setSources((current) => [...(current ?? []), source]);
            } catch (error) {
                notify(`${file.name} : ${errorMessage(error, 'envoi impossible.')}`, 'error');
            }
            setProgress({ done: index + 1, total: valid.length });
        }
        setProgress(null);
        if (fileInput.current) fileInput.current.value = '';
    }, [projectId, notify]);

    const handleDrop = (event: DragEvent) => {
        event.preventDefault();
        setDragging(false);
        if (!progress) void uploadFiles(Array.from(event.dataTransfer.files));
    };

    const handleAddText = async (event: FormEvent) => {
        event.preventDefault();
        const value = text.trim();
        if (!value) return;
        setAdding(true);
        try {
            const source = await createSourceDocument({
                type: tab === 'link' ? 'URL' : 'IDEA',
                filename: tab === 'link' ? value : value.slice(0, 80),
                url: value,
                project_id: projectId,
            });
            setSources((current) => [...(current ?? []), source]);
            setText('');
        } catch (error) {
            notify(errorMessage(error, 'La source n’a pas pu être ajoutée.'), 'error');
        } finally {
            setAdding(false);
        }
    };

    const handleDelete = async (source: SourceDocument) => {
        try {
            await deleteSourceDocument(source.id);
            setSources((current) => (current ?? []).filter(({ id }) => id !== source.id));
        } catch (error) {
            notify(errorMessage(error, 'La source n’a pas pu être supprimée.'), 'error');
        }
    };

    const handleNext = async () => {
        setSaving(true);
        try {
            await upsertGenerationParams(projectId, {
                category,
                format: getVideoFormatForPlatform(state.platforms[0]),
            });
            navigate(`/projects/${projectId}/terms`);
        } catch (error) {
            notify(errorMessage(error, 'Les réglages n’ont pas pu être enregistrés.'), 'error');
            setSaving(false);
        }
    };

    const hasSources = (sources?.length ?? 0) > 0;

    return (
        <ProjectStepLayout
            state={state}
            current="ingestion"
            description="Donnez à l’IA la matière dont elle a besoin : documents, page web ou simple idée."
            actionHint={hasSources ? undefined : 'Ajoutez au moins une source pour continuer.'}
            action={(
                <Button onClick={() => void handleNext()} disabled={!hasSources || Boolean(progress)} loading={saving}>
                    Continuer <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
            )}
        >
            <div className="grid items-start gap-6 lg:grid-cols-[1fr_300px]">
                <section className="panel overflow-hidden">
                    <div className="flex gap-1 border-b border-gray-200 p-2" role="tablist" aria-label="Type de source">
                        {TABS.map(({ id, label, icon: Icon }) => (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={tab === id}
                                onClick={() => { setTab(id); setText(''); }}
                                className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors sm:flex-none ${tab === id ? 'bg-brand-50 text-brand-700' : 'text-gray-600 hover:bg-gray-100'}`}
                            >
                                <Icon className="h-4 w-4" aria-hidden="true" /> {label}
                            </button>
                        ))}
                    </div>

                    <div className="p-5">
                        {tab === 'file' ? (
                            <div
                                onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }}
                                onDrop={handleDrop}
                                className={`rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${dragging ? 'border-brand-500 bg-brand-50' : 'border-gray-300'}`}
                            >
                                <input
                                    ref={fileInput}
                                    id="source-files"
                                    type="file"
                                    multiple
                                    accept=".pdf,.docx,.pptx"
                                    className="sr-only"
                                    disabled={Boolean(progress)}
                                    onChange={(event) => void uploadFiles(Array.from(event.target.files ?? []))}
                                />
                                {progress ? (
                                    <div role="status">
                                        <p className="text-sm font-medium text-gray-900">Envoi du fichier {Math.min(progress.done + 1, progress.total)} sur {progress.total}</p>
                                        <div className="mx-auto mt-3 h-1.5 max-w-xs overflow-hidden rounded-full bg-gray-200">
                                            <div className="h-full bg-primary transition-all" style={{ width: `${Math.max(8, (progress.done / progress.total) * 100)}%` }} />
                                        </div>
                                    </div>
                                ) : (
                                    <>
                                        <p className="font-medium text-gray-900">Déposez vos fichiers ici</p>
                                        <p className="mt-1 text-sm text-gray-500">PDF, DOCX ou PPTX</p>
                                        <Button variant="outline" className="mt-5" onClick={() => fileInput.current?.click()}>Choisir des fichiers</Button>
                                    </>
                                )}
                            </div>
                        ) : (
                            <form onSubmit={handleAddText}>
                                <label htmlFor="source-text" className="field-label">
                                    {tab === 'link' ? 'Adresse de la page' : 'Décrivez votre idée'}
                                </label>
                                {tab === 'link' ? (
                                    <input id="source-text" type="url" required placeholder="https://www.exemple.com/produit" value={text} onChange={(event) => setText(event.target.value)} className="field" />
                                ) : (
                                    <textarea id="source-text" rows={5} required maxLength={2000} placeholder="Ce que le contenu doit dire, à qui, et l’action attendue." value={text} onChange={(event) => setText(event.target.value)} className="field resize-y" />
                                )}
                                <Button type="submit" variant="outline" className="mt-3" loading={adding} disabled={!text.trim()}>
                                    {tab === 'link' ? 'Ajouter le lien' : 'Ajouter l’idée'}
                                </Button>
                            </form>
                        )}
                    </div>

                    <div className="border-t border-gray-200">
                        {sources === null ? (
                            <p className="flex items-center gap-2 px-5 py-4 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Chargement des sources</p>
                        ) : !hasSources ? (
                            <p className="px-5 py-4 text-sm text-gray-500">Aucune source pour l’instant.</p>
                        ) : (
                            <ul className="divide-y divide-gray-100">
                                {sources.map((source) => {
                                    const Icon = source.type === 'URL' ? Link2 : source.type === 'IDEA' ? Lightbulb : FileText;
                                    return (
                                        <li key={source.id} className="flex items-center gap-3 px-5 py-3">
                                            <Icon className="h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
                                            <span className="min-w-0 flex-1 truncate text-sm text-gray-800" title={source.type === 'IDEA' ? source.url : source.filename}>
                                                {source.filename}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => void handleDelete(source)}
                                                aria-label={`Retirer ${source.filename}`}
                                                className="rounded-lg p-2 text-gray-500 transition-colors hover:bg-red-50 hover:text-red-700"
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                </section>

                <section className="panel p-5">
                    <div>
                        <label htmlFor="offer" className="field-label">Ce que vous présentez</label>
                        <select id="offer" value={category} onChange={(event) => setCategory(event.target.value)} className="field">
                            {OFFER_CATEGORIES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                        </select>
                        <p className="mt-1.5 text-sm text-gray-500">L’IA cherchera les informations propres à ce type d’offre.</p>
                    </div>
                </section>
            </div>
        </ProjectStepLayout>
    );
};

export default ProjectIngestion;
