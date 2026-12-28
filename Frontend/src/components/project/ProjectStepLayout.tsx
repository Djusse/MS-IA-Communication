/**
 * Cadre commun aux étapes d'un projet : titre, avancement cliquable, contenu,
 * et une seule barre d'actions en bas (précédent / suivant).
 */
import { type ReactNode } from 'react';
import { ArrowLeft, Check } from 'lucide-react';
import { Link } from 'react-router-dom';
import { canNavigateTo, type ProjectState } from '../../hooks/useProjectState';
import { PageHeader } from '../ui/PageHeader';
import { PlatformIcon, platformLabel } from '../ui/PlatformIcon';

export type ProjectStep = 'ingestion' | 'terms' | 'script' | 'video' | 'publication';

const VIDEO_STEPS: Array<{ id: ProjectStep; label: string }> = [
    { id: 'ingestion', label: 'Sources' },
    { id: 'terms', label: 'Termes' },
    { id: 'script', label: 'Script' },
    { id: 'video', label: 'Vidéo' },
    { id: 'publication', label: 'Publication' },
];
const MESSAGE_STEPS: Array<{ id: ProjectStep; label: string }> = [
    { id: 'ingestion', label: 'Sources' },
    { id: 'terms', label: 'Message' },
    { id: 'publication', label: 'Publication' },
];

interface ProjectStepLayoutProps {
    state: ProjectState;
    current: ProjectStep;
    /** Une phrase sur ce qu'il y a à faire ici. */
    description: string;
    children: ReactNode;
    /** Bouton principal de l'étape. */
    action?: ReactNode;
    /** Explique pourquoi l'action est indisponible, ou ce qu'elle déclenche. */
    actionHint?: ReactNode;
}

const ProjectStepLayout = ({ state, current, description, children, action, actionHint }: ProjectStepLayoutProps) => {
    const steps = state.publicationType === 'message_linkedin' ? MESSAGE_STEPS : VIDEO_STEPS;
    const currentIndex = steps.findIndex((step) => step.id === current);
    const previous = steps[currentIndex - 1];
    const stepPath = (step: ProjectStep) => `/projects/${state.projectId}/${step}`;
    const isReachable = (step: ProjectStep) =>
        // Les termes se remplissent dès qu'une source existe.
        !state.isLoading && canNavigateTo(step === 'terms' ? 'script' : step, state);
    const platform = state.platforms[0];

    return (
        <div className="mx-auto max-w-6xl">
            <PageHeader
                back={{ to: '/dashboard', label: 'Tableau de bord' }}
                title={state.projectName || <span className="inline-block h-7 w-64 animate-pulse rounded bg-gray-200" />}
                description={description}
                actions={platform && (
                    <span className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700">
                        <PlatformIcon platform={platform} />
                        {state.publicationType === 'message_linkedin' ? 'Message' : 'Vidéo'} {platformLabel(platform)}
                    </span>
                )}
            />

            <nav aria-label="Étapes du projet" className="mb-6 border-b border-gray-200">
                <ol className="no-scrollbar flex justify-between gap-3 overflow-x-auto sm:justify-start sm:gap-10">
                    {steps.map(({ id, label }, index) => {
                        const isCurrent = id === current;
                        const isDone = index < currentIndex;
                        const reachable = !isCurrent && isReachable(id);
                        const content = (
                            <>
                                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${isCurrent
                                    ? 'bg-primary text-white'
                                    : isDone ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-200 text-gray-600'}`}
                                >
                                    {isDone ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}
                                </span>
                                <span className={isCurrent ? undefined : 'sr-only sm:not-sr-only'}>{label}</span>
                            </>
                        );
                        const className = `-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 py-3 text-sm font-medium ${isCurrent
                            ? 'border-primary text-gray-900'
                            : 'border-transparent text-gray-500'}`;
                        return (
                            <li key={id}>
                                {reachable
                                    ? <Link to={stepPath(id)} className={`${className} hover:text-gray-900`}>{content}</Link>
                                    : <span className={className} aria-current={isCurrent ? 'step' : undefined}>{content}</span>}
                            </li>
                        );
                    })}
                </ol>
            </nav>

            {children}

            {(previous || action) && (
                <div className="sticky bottom-0 z-20 -mx-4 mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 bg-gray-50 px-4 py-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
                    {previous ? (
                        <Link to={stepPath(previous.id)} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-sm font-medium text-gray-600 hover:text-gray-900">
                            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {previous.label}
                        </Link>
                    ) : <span />}
                    <div className="flex flex-1 items-center justify-end gap-4">
                        {actionHint && <p className="hidden text-right text-sm text-gray-500 md:block">{actionHint}</p>}
                        {action}
                    </div>
                </div>
            )}
        </div>
    );
};

export default ProjectStepLayout;
