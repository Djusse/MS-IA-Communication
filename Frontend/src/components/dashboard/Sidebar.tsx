/** Navigation principale. Dans un projet, elle donne aussi accès à ses historiques. */
import {
    Building2, CalendarDays, FileText, Film, LayoutDashboard, LayoutTemplate, LogOut, PanelLeftClose, PanelLeftOpen,
    Send, Settings, Share2, Video, X, type LucideIcon,
} from 'lucide-react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { usePublicationAlerts } from '../../context/publicationAlerts';
import { useAuth } from '../../context/AuthContext';
import { useTranslation } from '../../context/LanguageContext';
import logo from '../../assets/logo_pour_fond_noir.png';

interface SidebarProps {
    collapsed: boolean;
    onToggleCollapsed: () => void;
    drawerOpen: boolean;
    onCloseDrawer: () => void;
}

interface NavItem {
    icon: LucideIcon;
    label: string;
    path: string;
    /** Autres adresses qui gardent cet élément allumé. */
    matches?: RegExp;
    /** Nombre d'alertes à signaler sur cet élément. */
    alerts?: number;
}

const PROJECT_PATH = /^\/projects\/(?!new$|create$)([^/]+)/;

const Sidebar = ({ collapsed, onToggleCollapsed, drawerOpen, onCloseDrawer }: SidebarProps) => {
    const { t } = useTranslation();
    const { logout, user } = useAuth();
    const navigate = useNavigate();
    const { alerts } = usePublicationAlerts();
    const { pathname } = useLocation();
    const projectId = pathname.match(PROJECT_PATH)?.[1];

    const mainItems: NavItem[] = [
        { icon: LayoutDashboard, label: t('nav.projects'), path: '/dashboard', matches: /^\/(projects(?!\/[^/]+\/(history|video-history|publications))|pipeline|sheets)/ },
        { icon: Video, label: t('nav.media'), path: '/video-monitor', alerts: alerts.length },
        { icon: CalendarDays, label: t('nav.calendar'), path: '/calendar' },
        { icon: Share2, label: t('nav.social'), path: '/social' },
        { icon: Building2, label: t('nav.branding'), path: '/branding' },
        { icon: LayoutTemplate, label: t('nav.templates'), path: '/templates' },
        { icon: Settings, label: t('nav.settings'), path: '/settings' },
    ];
    const projectItems: NavItem[] = projectId ? [
        { icon: FileText, label: t('nav.scriptHistory'), path: `/projects/${projectId}/history` },
        { icon: Film, label: t('nav.videoHistory'), path: `/projects/${projectId}/video-history` },
        { icon: Send, label: t('nav.publicationHistory'), path: `/projects/${projectId}/publications` },
    ] : [];

    const handleLogout = async () => {
        await logout();
        navigate('/login');
    };

    const userName = user?.name || t('auth.userPlaceholder');
    // Le mode réduit ne concerne que l'ordinateur : le tiroir mobile montre toujours les libellés.
    const labelClass = collapsed ? 'lg:hidden' : '';

    const renderItem = ({ icon: Icon, label, path, matches, alerts: count = 0 }: NavItem) => {
        const active = pathname === path || Boolean(matches?.test(pathname));
        return (
            <li key={path}>
                <NavLink
                    to={path}
                    title={collapsed ? label : undefined}
                    aria-current={active ? 'page' : undefined}
                    className={`relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${collapsed ? 'lg:justify-center lg:px-0' : ''} ${active
                        ? 'bg-ink-soft text-white'
                        : 'text-gray-300 hover:bg-ink-soft/60 hover:text-white'}`}
                >
                    <Icon className={`h-5 w-5 shrink-0 ${active ? 'text-brand-300' : 'text-gray-400'}`} aria-hidden="true" />
                    <span className={`truncate ${labelClass}`}>{label}</span>
                    {count > 0 && (
                        <span className={`ml-auto rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-semibold leading-none tabular-nums text-white ${collapsed ? 'lg:absolute lg:right-1.5 lg:top-1' : ''}`}>
                            {count}<span className="sr-only"> à vérifier</span>
                        </span>
                    )}
                </NavLink>
            </li>
        );
    };

    return (
        <aside
            className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-ink transition-all duration-200 lg:visible lg:translate-x-0 ${drawerOpen ? 'visible translate-x-0' : 'invisible -translate-x-full'} ${collapsed ? 'lg:w-[72px]' : 'lg:w-60'}`}
        >
            <div className={`flex h-20 items-center gap-3 px-4 ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}>
                <img src={logo} alt="MegaSoft" className="h-12 w-12 shrink-0 object-contain" />
                <span className={`text-sm font-semibold leading-tight text-white ${labelClass}`}>
                    MS IA<br />communication
                </span>
                <button type="button" onClick={onCloseDrawer} aria-label="Fermer le menu" className="ml-auto rounded-lg p-2 text-gray-300 hover:bg-ink-soft lg:hidden">
                    <X className="h-5 w-5" />
                </button>
            </div>

            <nav className="flex-1 overflow-y-auto px-3 py-3" aria-label="Navigation principale">
                <ul className="space-y-1">{mainItems.map(renderItem)}</ul>
                {projectItems.length > 0 && (
                    <>
                        <p className={`mb-2 mt-6 px-3 text-xs font-medium text-gray-400 ${labelClass}`}>{t('nav.currentProject')}</p>
                        {collapsed && <div className="my-4 hidden border-t border-ink-line lg:block" />}
                        <ul className="space-y-1">{projectItems.map(renderItem)}</ul>
                    </>
                )}
            </nav>

            <div className="border-t border-ink-line p-3">
                <div className={`flex items-center gap-3 px-2 py-2 ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-500 text-sm font-semibold text-white" aria-hidden="true">
                        {userName.charAt(0).toUpperCase()}
                    </span>
                    <span className={`min-w-0 ${labelClass}`}>
                        <span className="block truncate text-sm font-medium text-white">{userName}</span>
                        <span className="block truncate text-xs text-gray-400">{user?.email}</span>
                    </span>
                </div>
                <div className={`mt-1 flex gap-1 ${collapsed ? 'lg:flex-col' : ''}`}>
                    <button
                        type="button"
                        onClick={handleLogout}
                        title={t('auth.logout')}
                        className={`flex flex-1 items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-gray-300 transition-colors hover:bg-ink-soft hover:text-white ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}
                    >
                        <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className={labelClass}>{t('auth.logout')}</span>
                    </button>
                    <button
                        type="button"
                        onClick={onToggleCollapsed}
                        title={collapsed ? t('nav.toggleExpand') : t('nav.toggleCollapse')}
                        aria-label={collapsed ? t('nav.toggleExpand') : t('nav.toggleCollapse')}
                        className="hidden items-center justify-center rounded-lg px-3 py-2 text-gray-400 transition-colors hover:bg-ink-soft hover:text-white lg:flex"
                    >
                        {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
                    </button>
                </div>
            </div>
        </aside>
    );
};

export default Sidebar;
