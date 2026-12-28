/** Création d'un projet : type de contenu, réseau, nom. Un seul écran, sans fenêtre intermédiaire. */
import { useState, type FormEvent } from 'react';
import { MessageSquareText, Video, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { createProject, type Project } from '../api/projects';
import { createSourceDocument } from '../api/sources';
import Button from '../components/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { PlatformIcon, platformLabel } from '../components/ui/PlatformIcon';
import { useToast } from '../components/ui/toastContext';
import { errorMessage } from '../utils/errors';

type PublicationType = Project['publication_type'];

const CONTENT_TYPES: Array<{ id: PublicationType; icon: LucideIcon; title: string; description: string; steps: string }> = [
    {
        id: 'video',
        icon: Video,
        title: 'Vidéo',
        description: 'Un script narré, une voix off et un montage à vos couleurs.',
        steps: 'Sources, termes, script, vidéo, publication',
    },
    {
        id: 'message_linkedin',
        icon: MessageSquareText,
        title: 'Message LinkedIn',
        description: 'Un texte rédigé pour votre page LinkedIn, sans vidéo.',
        steps: 'Sources, message, publication',
    },
];

const NETWORKS: Array<{ id: string; format: string }> = [
    { id: 'TIKTOK', format: 'Vertical 9:16' },
    { id: 'LINKEDIN', format: 'Horizontal 16:9' },
    { id: 'YOUTUBE', format: 'Horizontal 16:9' },
    { id: 'FACEBOOK', format: 'Carré 1:1' },
];

const optionClass = (selected: boolean) =>
    `flex rounded-xl border bg-white text-left transition-colors ${selected
        ? 'border-brand-500 ring-1 ring-brand-500'
        : 'border-gray-300 hover:border-gray-400'}`;

const CreateProjectPage = () => {
    const navigate = useNavigate();
    const notify = useToast();
    const [type, setType] = useState<PublicationType>('video');
    const [network, setNetwork] = useState<string | null>(null);
    const [name, setName] = useState('');
    const [idea, setIdea] = useState('');
    const [error, setError] = useState('');
    const [creating, setCreating] = useState(false);

    const handleSubmit = async (event: FormEvent) => {
        event.preventDefault();
        const platform = type === 'message_linkedin' ? 'LINKEDIN' : network;
        if (!platform) {
            setError('Choisissez le réseau auquel la vidéo est destinée.');
            return;
        }
        setCreating(true);
        setError('');
        try {
            const project = await createProject(name.trim(), [platform], type);
            if (idea.trim()) {
                // L'idée devient la première source du projet, visible à l'étape suivante.
                await createSourceDocument({
                    type: 'IDEA', filename: 'Idée de départ', url: idea.trim(), project_id: project.id,
                }).catch(() => notify('Projet créé, mais l’idée n’a pas été enregistrée. Ajoutez-la dans les sources.', 'error'));
            }
            window.dispatchEvent(new Event('project-created'));
            navigate(`/projects/${project.id}`);
        } catch (err) {
            setError(errorMessage(err, 'Le projet n’a pas pu être créé.'));
            setCreating(false);
        }
    };

    return (
        <div className="mx-auto max-w-3xl">
            <PageHeader back={{ to: '/dashboard', label: 'Tableau de bord' }} title="Nouveau projet" />

            <form onSubmit={handleSubmit} className="space-y-8">
                <fieldset>
                    <legend className="mb-3 font-semibold text-gray-900">Que voulez-vous produire ?</legend>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {CONTENT_TYPES.map(({ id, icon: Icon, title, description, steps }) => (
                            <button key={id} type="button" aria-pressed={type === id} onClick={() => setType(id)} className={`${optionClass(type === id)} gap-4 p-5`}>
                                <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${type === id ? 'text-brand-600' : 'text-gray-500'}`} aria-hidden="true" />
                                <span>
                                    <span className="block font-semibold text-gray-900">{title}</span>
                                    <span className="mt-1 block text-sm leading-relaxed text-gray-600">{description}</span>
                                    <span className="mt-3 block text-xs text-gray-500">{steps}</span>
                                </span>
                            </button>
                        ))}
                    </div>
                </fieldset>

                {type === 'video' && (
                    <fieldset>
                        <legend className="font-semibold text-gray-900">Pour quel réseau ?</legend>
                        <p className="mb-3 mt-0.5 text-sm text-gray-500">Le format de la vidéo et le ton du script s’adaptent au réseau.</p>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                            {NETWORKS.map(({ id, format }) => (
                                <button key={id} type="button" aria-pressed={network === id} onClick={() => { setNetwork(id); setError(''); }} className={`${optionClass(network === id)} flex-col gap-3 p-4`}>
                                    <PlatformIcon platform={id} className="h-6 w-6" />
                                    <span>
                                        <span className="block text-sm font-semibold text-gray-900">{platformLabel(id)}</span>
                                        <span className="block text-xs text-gray-500">{format}</span>
                                    </span>
                                </button>
                            ))}
                        </div>
                    </fieldset>
                )}

                <div className="space-y-5">
                    <div>
                        <label htmlFor="project-name" className="field-label">Nom du projet</label>
                        <input
                            id="project-name"
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            placeholder="Lancement du nouveau logiciel"
                            maxLength={255}
                            required
                            className="field"
                        />
                    </div>
                    <div>
                        <label htmlFor="project-idea" className="field-label">
                            Votre idée <span className="font-normal text-gray-500">(facultatif)</span>
                        </label>
                        <textarea
                            id="project-idea"
                            value={idea}
                            onChange={(event) => setIdea(event.target.value)}
                            rows={4}
                            placeholder="Ce que la vidéo doit dire, à qui, et l’action attendue."
                            className="field resize-y"
                        />
                        <p className="mt-1.5 text-sm text-gray-500">Vous pourrez ajouter des documents et des liens à l’étape suivante.</p>
                    </div>
                </div>

                {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

                <div className="flex justify-end gap-2 border-t border-gray-200 pt-5">
                    <Button variant="outline" onClick={() => navigate('/dashboard')} disabled={creating} type="button">Annuler</Button>
                    <Button type="submit" loading={creating} loadingText="Création…">Créer le projet</Button>
                </div>
            </form>
        </div>
    );
};

export default CreateProjectPage;
