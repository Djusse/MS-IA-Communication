/** Tableau de bord : créer, voir où l'on en est, reprendre un projet. */
import { useEffect, useState } from 'react';
import { ChevronRight, FileSpreadsheet, PenLine, Sheet, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getDashboardStats, type DashboardStats } from '../api/logs';
import ProjectsTable from '../components/dashboard/ProjectsTable';
import PublicationAlerts from '../components/publications/PublicationAlerts';
import { PageHeader } from '../components/ui/PageHeader';
import { useAuth } from '../context/AuthContext';
import { useTranslation } from '../context/LanguageContext';

const CREATION_PATHS: Array<{ icon: LucideIcon; title: string; description: string; to: string }> = [
    {
        icon: PenLine,
        title: 'Un contenu, étape par étape',
        description: 'Partez d’un document, d’un lien ou d’une idée et validez chaque étape.',
        to: '/projects/new',
    },
    {
        icon: FileSpreadsheet,
        title: 'Plusieurs contenus depuis Excel',
        description: 'Importez un fichier : une ligne donne une vidéo ou un message.',
        to: '/pipeline/upload',
    },
    {
        icon: Sheet,
        title: 'Plusieurs contenus depuis Google Sheets',
        description: 'Reliez une feuille partagée et planifiez les publications.',
        to: '/sheets/connect',
    },
];

const greeting = (): string => (new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir');

const Dashboard = () => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const [stats, setStats] = useState<DashboardStats | null>(null);

    useEffect(() => {
        let active = true;
        const load = () => {
            getDashboardStats()
                .then((data) => active && setStats(data))
                .catch((error) => console.error('Statistiques indisponibles', error));
        };
        load();
        window.addEventListener('project-created', load);
        return () => {
            active = false;
            window.removeEventListener('project-created', load);
        };
    }, []);

    const metrics = [
        { label: t('dashboard.metrics.videosGenerated'), value: stats?.videosGenerated },
        { label: t('dashboard.metrics.linkedinMessagesGenerated'), value: stats?.linkedinMessagesGenerated },
        { label: t('dashboard.metrics.mediaPublished'), value: stats?.mediaPublished },
        { label: t('dashboard.metrics.mediaScheduled'), value: stats?.mediaScheduled },
    ];

    return (
        <div className="mx-auto max-w-7xl">
            <PageHeader
                title={`${greeting()}${user?.name ? ` ${user.name}` : ''}`}
                description="Que voulez-vous créer aujourd’hui ?"
            />

            <PublicationAlerts />

            <section aria-label="Créer un contenu" className="grid gap-3 lg:grid-cols-3">
                {CREATION_PATHS.map(({ icon: Icon, title, description, to }) => (
                    <Link key={to} to={to} className="panel group flex items-start gap-4 p-5 transition-colors hover:border-brand-400">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 transition-colors group-hover:bg-brand-600 group-hover:text-white">
                            <Icon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="block font-semibold leading-snug text-gray-900">{title}</span>
                            <span className="mt-1 block text-sm leading-relaxed text-gray-500">{description}</span>
                        </span>
                        <ChevronRight className="mt-2.5 h-4 w-4 shrink-0 text-gray-400 group-hover:text-brand-600" aria-hidden="true" />
                    </Link>
                ))}
            </section>

            <section aria-label={t('dashboard.sections.statistics')} className="panel mt-6 grid grid-cols-2 overflow-hidden lg:grid-cols-4">
                {metrics.map(({ label, value }, index) => (
                    <div
                        key={label}
                        className={`border-gray-200 px-5 py-4 ${index % 2 ? 'border-l' : ''} ${index > 1 ? 'border-t lg:border-t-0' : ''} ${index === 2 ? 'lg:border-l' : ''}`}
                    >
                        <p className="text-2xl font-bold tabular-nums text-gray-900">{value ?? '–'}</p>
                        <p className="mt-0.5 text-sm text-gray-500">{label}</p>
                    </div>
                ))}
            </section>

            <section className="mt-8">
                <h2 className="mb-3 text-lg font-semibold text-gray-900">{t('projects.tabs.all')}</h2>
                <ProjectsTable />
            </section>
        </div>
    );
};

export default Dashboard;
