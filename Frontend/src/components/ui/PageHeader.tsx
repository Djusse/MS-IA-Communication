/** En-tête commun à toutes les pages : retour, titre, description, actions. */
import { type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

interface PageHeaderProps {
    title: ReactNode;
    description?: ReactNode;
    back?: { to: string; label: string };
    actions?: ReactNode;
}

export const PageHeader = ({ title, description, back, actions }: PageHeaderProps) => (
    <header className="mb-6">
        {back && (
            <Link
                to={back.to}
                className="mb-3 inline-flex items-center gap-1.5 rounded text-sm font-medium text-gray-500 transition-colors hover:text-gray-900"
            >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                {back.label}
            </Link>
        )}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
                <h1 className="break-words text-2xl font-bold tracking-tight text-gray-900">{title}</h1>
                {description && (
                    <p className="mt-1 max-w-2xl text-sm leading-relaxed text-gray-500">{description}</p>
                )}
            </div>
            {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
    </header>
);
