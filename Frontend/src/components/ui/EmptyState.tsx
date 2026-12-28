/** État vide : dit ce qui manque et propose l'action suivante. */
import { type ReactNode } from 'react';
import { type LucideIcon } from 'lucide-react';

interface EmptyStateProps {
    icon: LucideIcon;
    title: string;
    description?: ReactNode;
    action?: ReactNode;
    className?: string;
}

export const EmptyState = ({ icon: Icon, title, description, action, className = '' }: EmptyStateProps) => (
    <div className={`flex flex-col items-center px-6 py-14 text-center ${className}`}>
        <Icon className="mb-4 h-8 w-8 text-gray-400" strokeWidth={1.5} aria-hidden="true" />
        <p className="font-semibold text-gray-900">{title}</p>
        {description && <p className="mt-1 max-w-sm text-sm leading-relaxed text-gray-500">{description}</p>}
        {action && <div className="mt-5">{action}</div>}
    </div>
);
