/** Cadre commun aux trois historiques d'un projet : scripts, vidéos, publications. */
import { useState, type ReactNode } from 'react';
import { Loader2, type LucideIcon } from 'lucide-react';
import { EmptyState } from '../ui/EmptyState';
import { Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Pagination } from '../ui/Pagination';

const PAGE_SIZE = 10;

interface HistoryPageProps<T> {
    title: string;
    projectName: string;
    items: T[] | null;
    error: string | null;
    empty: { icon: LucideIcon; title: string; description: string; action?: ReactNode };
    renderItem: (item: T) => ReactNode;
    children?: ReactNode;
}

const HistoryPage = <T,>({ title, projectName, items, error, empty, renderItem, children }: HistoryPageProps<T>) => {
    const [page, setPage] = useState(1);
    const lastPage = Math.max(1, Math.ceil((items?.length ?? 0) / PAGE_SIZE));
    const current = Math.min(page, lastPage);

    return (
        <div className="mx-auto max-w-5xl">
            <PageHeader back={{ to: '/dashboard', label: 'Tableau de bord' }} title={title} description={projectName} />
            {error && <Notice tone="danger" className="mb-4">{error}</Notice>}
            {!items && !error && <p role="status" className="flex items-center justify-center gap-2 py-24 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Chargement</p>}
            {items && (
                <div className="panel">
                    {items.length === 0 ? <EmptyState {...empty} /> : (
                        <>
                            <ul className="divide-y divide-gray-200">
                                {items.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(renderItem)}
                            </ul>
                            <Pagination page={current} pageSize={PAGE_SIZE} total={items.length} onChange={setPage} />
                        </>
                    )}
                </div>
            )}
            {children}
        </div>
    );
};

export default HistoryPage;
