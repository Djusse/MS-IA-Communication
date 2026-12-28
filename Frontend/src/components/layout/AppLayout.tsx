/**
 * Cadre commun des pages connectées : navigation fixe sur ordinateur, tiroir
 * sur mobile et tablette. Le choix « réduit » est conservé d'une page à l'autre.
 */
import { useEffect, useState } from 'react';
import { Menu } from 'lucide-react';
import { Outlet, useLocation } from 'react-router-dom';
import PublicationAlertsProvider from '../../context/PublicationAlertsProvider';
import Sidebar from '../dashboard/Sidebar';
import logo from '../../assets/logo_pour_fond_noir.png';

const STORAGE_KEY = 'sidebar_collapsed';

const AppLayout = () => {
    const { pathname } = useLocation();
    const [collapsed, setCollapsed] = useState(() => localStorage.getItem(STORAGE_KEY) === '1');
    // Le tiroir mobile est lié à la page où il a été ouvert : changer de page le ferme.
    const [drawerPath, setDrawerPath] = useState<string | null>(null);
    const drawerOpen = drawerPath === pathname;

    useEffect(() => {
        window.scrollTo(0, 0);
    }, [pathname]);

    useEffect(() => {
        if (!drawerOpen) return undefined;
        const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setDrawerPath(null);
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [drawerOpen]);

    const toggleCollapsed = () => {
        localStorage.setItem(STORAGE_KEY, collapsed ? '0' : '1');
        setCollapsed(!collapsed);
    };

    return (
        <PublicationAlertsProvider>
            <div className="min-h-screen">
                <header className="sticky top-0 z-30 flex h-14 items-center gap-3 bg-ink px-3 lg:hidden">
                    <button
                        type="button"
                        onClick={() => setDrawerPath(pathname)}
                        aria-label="Ouvrir le menu"
                        className="rounded-lg p-2 text-white hover:bg-ink-soft"
                    >
                        <Menu className="h-5 w-5" />
                    </button>
                    <img src={logo} alt="" className="h-8 w-8 object-contain" />
                    <span className="font-semibold text-white">MS IA-communication</span>
                </header>

                {drawerOpen && (
                    <div className="fixed inset-0 z-40 animate-fadeIn bg-ink/60 lg:hidden" onClick={() => setDrawerPath(null)} aria-hidden="true" />
                )}

                <Sidebar
                    collapsed={collapsed}
                    onToggleCollapsed={toggleCollapsed}
                    drawerOpen={drawerOpen}
                    onCloseDrawer={() => setDrawerPath(null)}
                />

                <main className={`px-4 py-6 transition-[margin] duration-200 sm:px-6 lg:px-8 lg:py-8 ${collapsed ? 'lg:ml-[72px]' : 'lg:ml-60'}`}>
                    <Outlet />
                </main>
            </div>
        </PublicationAlertsProvider>
    );
};

export default AppLayout;
