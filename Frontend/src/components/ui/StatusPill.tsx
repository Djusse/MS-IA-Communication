/** Pastille d'état : la couleur porte le sens, le libellé reste lisible sans elle. */
import { type ReactNode } from 'react';

export type StatusTone = 'neutral' | 'info' | 'progress' | 'success' | 'warning' | 'danger';

const TONES: Record<StatusTone, { box: string; dot: string }> = {
    neutral: { box: 'bg-gray-100 text-gray-700', dot: 'bg-gray-400' },
    info: { box: 'bg-brand-50 text-brand-700', dot: 'bg-brand-500' },
    progress: { box: 'bg-brand-50 text-brand-700', dot: 'bg-brand-500 animate-pulse' },
    success: { box: 'bg-emerald-50 text-emerald-800', dot: 'bg-emerald-500' },
    warning: { box: 'bg-amber-50 text-amber-800', dot: 'bg-amber-500' },
    danger: { box: 'bg-red-50 text-red-700', dot: 'bg-red-500' },
};

export const StatusPill = ({ tone, children }: { tone: StatusTone; children: ReactNode }) => (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${TONES[tone].box}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${TONES[tone].dot}`} aria-hidden="true" />
        {children}
    </span>
);
