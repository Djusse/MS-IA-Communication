import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationProps {
    page: number;
    pageSize: number;
    total: number;
    onChange: (page: number) => void;
}

export const Pagination = ({ page, pageSize, total, onChange }: PaginationProps) => {
    const pages = Math.max(1, Math.ceil(total / pageSize));
    if (total === 0) return null;
    const first = (page - 1) * pageSize + 1;
    const buttonClass = 'rounded-lg border border-gray-300 bg-white p-2 text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-40';
    return (
        <div className="flex items-center justify-between gap-4 border-t border-gray-200 px-5 py-3 text-sm text-gray-500">
            <span className="tabular-nums">{first} à {Math.min(total, first + pageSize - 1)} sur {total}</span>
            {pages > 1 && (
                <div className="flex gap-2">
                    <button type="button" aria-label="Page précédente" className={buttonClass} disabled={page <= 1} onClick={() => onChange(page - 1)}>
                        <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button type="button" aria-label="Page suivante" className={buttonClass} disabled={page >= pages} onClick={() => onChange(page + 1)}>
                        <ChevronRight className="h-4 w-4" />
                    </button>
                </div>
            )}
        </div>
    );
};
