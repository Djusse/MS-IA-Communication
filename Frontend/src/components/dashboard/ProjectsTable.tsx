/** Liste des projets : recherche, filtre par avancement et actions sur chaque projet. */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, Copy, Download, FolderOpen, Pencil, Plus, Search, Share2, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
    deleteProject, duplicateProject, exportProject, getProjects, updateProject, type Project,
} from '../../api/projects';
import { useTranslation } from '../../context/LanguageContext';
import { formatDateTime } from '../../utils/date';
import { saveBlob } from '../../utils/download';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import { ActionMenu } from '../ui/ActionMenu';
import { EmptyState } from '../ui/EmptyState';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { Pagination } from '../ui/Pagination';
import { PlatformIcon, platformLabel } from '../ui/PlatformIcon';
import { StatusPill, type StatusTone } from '../ui/StatusPill';
import { useToast } from '../ui/toastContext';

type Status = Project['status'];
type TabId = 'ALL' | 'DRAFT' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';

const PAGE_SIZE = 10;
const TAB_STATUSES: Record<TabId, Status[] | null> = {
    ALL: null,
    DRAFT: ['DRAFT'],
    IN_PROGRESS: ['SCRIPT_VALIDATED', 'VIDEO_GENERATING'],
    COMPLETED: ['VIDEO_READY', 'PUBLISHED'],
    FAILED: ['FAILED'],
};
const STATUS_TONES: Record<Status, StatusTone> = {
    DRAFT: 'neutral',
    SCRIPT_VALIDATED: 'info',
    VIDEO_GENERATING: 'progress',
    VIDEO_READY: 'success',
    PUBLISHED: 'success',
    FAILED: 'danger',
};
const PLATFORMS = ['TIKTOK', 'LINKEDIN', 'YOUTUBE', 'FACEBOOK'];

const projectPath = (project: Project): string =>
    project.status === 'PUBLISHED' ? `/projects/${project.id}/summary` : `/projects/${project.id}`;

const ProjectsTable = () => {
    const { t, language } = useTranslation();
    const notify = useToast();
    const [projects, setProjects] = useState<Project[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<TabId>('ALL');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [renaming, setRenaming] = useState<Project | null>(null);
    const [changingPlatform, setChangingPlatform] = useState<Project | null>(null);
    const [deleting, setDeleting] = useState<Project | null>(null);
    const [busy, setBusy] = useState(false);

    const statusLabels: Record<Status, string> = {
        DRAFT: t('projects.status.draft'),
        SCRIPT_VALIDATED: t('projects.status.scriptValidated'),
        VIDEO_GENERATING: t('projects.status.videoGenerating'),
        VIDEO_READY: t('projects.status.videoReady'),
        PUBLISHED: t('projects.status.published'),
        FAILED: t('projects.status.failed'),
    };
    const tabs: Array<{ id: TabId; label: string }> = [
        { id: 'ALL', label: t('projects.tabs.everything') },
        { id: 'DRAFT', label: t('projects.tabs.drafts') },
        { id: 'IN_PROGRESS', label: t('projects.tabs.inProgress') },
        { id: 'COMPLETED', label: t('projects.tabs.completed') },
        { id: 'FAILED', label: t('projects.tabs.failed') },
    ];

    const load = useCallback(async () => {
        try {
            setProjects(await getProjects());
            setError(null);
        } catch (err) {
            setError(errorMessage(err, 'Impossible de charger les projets.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- l'état change après la réponse réseau
        void load();
        window.addEventListener('project-created', load);
        return () => window.removeEventListener('project-created', load);
    }, [load]);

    const countFor = (id: TabId) => projects.filter((p) => TAB_STATUSES[id]?.includes(p.status) ?? true).length;

    const visible = useMemo(() => {
        const query = search.trim().toLowerCase();
        return projects
            .filter((p) => TAB_STATUSES[tab]?.includes(p.status) ?? true)
            .filter((p) => !query || p.name.toLowerCase().includes(query))
            .sort((a, b) => b.created_at.localeCompare(a.created_at));
    }, [projects, tab, search]);
    const currentPage = Math.min(page, Math.max(1, Math.ceil(visible.length / PAGE_SIZE)));
    const rows = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

    /** Exécute une action serveur avec un seul traitement des erreurs. */
    const run = async (action: () => Promise<void>, success: string, failure: string) => {
        setBusy(true);
        try {
            await action();
            notify(success);
        } catch (err) {
            notify(errorMessage(err, failure), 'error');
        } finally {
            setBusy(false);
        }
    };

    const replaceProject = (updated: Project) =>
        setProjects((current) => current.map((p) => (p.id === updated.id ? updated : p)));

    const handleRename = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
        if (!renaming || !name) return;
        void run(async () => {
            replaceProject(await updateProject(renaming.id, { name }));
            setRenaming(null);
        }, 'Projet renommé', 'Le projet n’a pas pu être renommé.');
    };

    const handlePlatform = (platform: string) => {
        if (!changingPlatform) return;
        void run(async () => {
            replaceProject(await updateProject(changingPlatform.id, { platforms: [platform] }));
            setChangingPlatform(null);
        }, `Projet destiné à ${platformLabel(platform)}`, 'Le réseau n’a pas pu être modifié.');
    };

    const handleDelete = () => {
        if (!deleting) return;
        void run(async () => {
            await deleteProject(deleting.id);
            setProjects((current) => current.filter((p) => p.id !== deleting.id));
            setDeleting(null);
        }, 'Projet supprimé', 'Le projet n’a pas pu être supprimé.');
    };

    const actionsFor = (project: Project) => [
        { label: t('projects.rename'), icon: Pencil, onSelect: () => setRenaming(project) },
        // Un message LinkedIn n'a qu'une destination possible.
        ...(project.publication_type === 'message_linkedin' ? [] : [
            { label: t('projects.changeNetwork'), icon: Share2, onSelect: () => setChangingPlatform(project) },
        ]),
        {
            label: t('projects.duplicate'),
            icon: Copy,
            onSelect: () => void run(async () => {
                const copy = await duplicateProject(project.id, `${project.name} ${t('projects.actions.copySuffix')}`);
                setProjects((current) => [copy, ...current]);
            }, 'Projet dupliqué', 'Le projet n’a pas pu être dupliqué.'),
        },
        {
            label: t('projects.export'),
            icon: Download,
            onSelect: () => void run(async () => {
                saveBlob(await exportProject(project.id), `${project.name}_export.json`);
            }, 'Export téléchargé', 'L’export a échoué.'),
        },
        { label: t('projects.delete'), icon: Trash2, danger: true, onSelect: () => setDeleting(project) },
    ];

    if (loading) {
        return (
            <div className="panel divide-y divide-gray-100" aria-busy="true" aria-label={t('projects.loading')}>
                {[0, 1, 2, 3].map((row) => (
                    <div key={row} className="flex animate-pulse items-center gap-6 px-5 py-5">
                        <span className="h-4 w-1/3 rounded bg-gray-200" />
                        <span className="h-4 w-24 rounded bg-gray-100" />
                        <span className="ml-auto h-4 w-28 rounded bg-gray-100" />
                    </div>
                ))}
            </div>
        );
    }

    if (error) {
        return (
            <div className="panel">
                <EmptyState
                    icon={AlertCircle}
                    title="Projets indisponibles"
                    description={error}
                    action={<Button variant="outline" onClick={() => { setLoading(true); void load(); }}>{t('common.retry')}</Button>}
                />
            </div>
        );
    }

    return (
        <div className="panel overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-gray-200 px-5 py-3 md:flex-row md:items-center md:justify-between">
                <div className="no-scrollbar -mx-5 flex gap-1 overflow-x-auto px-5" role="tablist" aria-label={t('projects.status')}>
                    {tabs.map(({ id, label }) => (
                        <button
                            key={id}
                            type="button"
                            role="tab"
                            aria-selected={tab === id}
                            onClick={() => { setTab(id); setPage(1); }}
                            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${tab === id ? 'bg-brand-50 text-brand-700' : 'text-gray-600 hover:bg-gray-100'}`}
                        >
                            {label} <span className="tabular-nums opacity-60">{countFor(id)}</span>
                        </button>
                    ))}
                </div>
                <label className="relative block md:w-64">
                    <span className="sr-only">{t('projects.searchPlaceholder')}</span>
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
                    <input
                        type="search"
                        value={search}
                        onChange={(event) => { setSearch(event.target.value); setPage(1); }}
                        placeholder={t('projects.searchPlaceholder')}
                        className="field py-2 pl-9"
                    />
                </label>
            </div>

            {rows.length === 0 ? (
                <EmptyState
                    icon={FolderOpen}
                    title={projects.length === 0 ? 'Aucun projet pour l’instant' : t('projects.empty.noResults')}
                    description={projects.length === 0
                        ? 'Votre premier contenu se crée en quelques étapes.'
                        : 'Essayez un autre mot ou un autre filtre.'}
                    action={projects.length === 0 ? (
                        <Link to="/projects/new" className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-hover">
                            <Plus className="h-4 w-4" aria-hidden="true" /> Nouveau projet
                        </Link>
                    ) : undefined}
                />
            ) : (
                <ul className="divide-y divide-gray-100">
                    {rows.map((project) => (
                        <li key={project.id} className="relative flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-gray-50">
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white">
                                <PlatformIcon platform={project.platforms?.[0] ?? ''} className="h-5 w-5" />
                            </span>
                            <span className="min-w-0 flex-1">
                                {/* Le lien couvre toute la ligne ; les actions restent au-dessus. */}
                                <Link to={projectPath(project)} className="block truncate font-medium text-gray-900 after:absolute after:inset-0">
                                    {project.name}
                                </Link>
                                <span className="mt-0.5 block truncate text-sm text-gray-500">
                                    {project.publication_type === 'message_linkedin' ? 'Message' : 'Vidéo'} {project.platforms?.map(platformLabel).join(', ')}
                                    <span className="sm:hidden">, {statusLabels[project.status].toLowerCase()}</span>
                                </span>
                            </span>
                            <span className="hidden sm:block"><StatusPill tone={STATUS_TONES[project.status]}>{statusLabels[project.status]}</StatusPill></span>
                            <time dateTime={project.created_at} className="hidden w-40 shrink-0 text-right text-sm tabular-nums text-gray-500 lg:block">
                                {formatDateTime(project.created_at, language === 'fr' ? 'fr-FR' : 'en-US')}
                            </time>
                            <span className="relative"><ActionMenu label={`Actions pour ${project.name}`} actions={actionsFor(project)} /></span>
                        </li>
                    ))}
                </ul>
            )}
            <Pagination page={currentPage} pageSize={PAGE_SIZE} total={visible.length} onChange={setPage} />

            {renaming && (
                <Modal
                    title={t('projects.rename')}
                    onClose={() => setRenaming(null)}
                    locked={busy}
                    footer={(
                        <>
                            <Button variant="outline" onClick={() => setRenaming(null)} disabled={busy}>{t('common.cancel')}</Button>
                            <Button type="submit" form="rename-project" loading={busy}>{t('common.save')}</Button>
                        </>
                    )}
                >
                    <form id="rename-project" onSubmit={handleRename}>
                        <label htmlFor="project-name" className="field-label">{t('projects.name')}</label>
                        <input id="project-name" name="name" defaultValue={renaming.name} maxLength={255} required className="field" />
                    </form>
                </Modal>
            )}

            {changingPlatform && (
                <Modal
                    title={t('projects.changeNetwork')}
                    description="Le format et le style des prochaines générations suivront ce réseau."
                    onClose={() => setChangingPlatform(null)}
                    locked={busy}
                >
                    <div className="grid grid-cols-2 gap-2">
                        {PLATFORMS.map((platform) => {
                            const selected = changingPlatform.platforms?.includes(platform);
                            return (
                                <button
                                    key={platform}
                                    type="button"
                                    disabled={busy || selected}
                                    aria-pressed={selected}
                                    onClick={() => handlePlatform(platform)}
                                    className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-colors ${selected ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-gray-300 text-gray-800 hover:border-brand-400'}`}
                                >
                                    <PlatformIcon platform={platform} className="h-5 w-5" /> {platformLabel(platform)}
                                </button>
                            );
                        })}
                    </div>
                </Modal>
            )}

            {deleting && (
                <ConfirmDialog
                    title={`Supprimer « ${deleting.name} » ?`}
                    description="Les scripts, les vidéos et l’historique de ce projet seront supprimés définitivement."
                    confirmLabel={t('projects.delete')}
                    loading={busy}
                    onConfirm={handleDelete}
                    onClose={() => setDeleting(null)}
                />
            )}
        </div>
    );
};

export default ProjectsTable;
