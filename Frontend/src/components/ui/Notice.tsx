/** Message placé dans la page (à la différence du toast, il reste affiché). */
import { type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

export type NoticeTone = 'info' | 'success' | 'warning' | 'danger';

const TONES = {
    info: { box: 'border-brand-200 bg-brand-50 text-brand-900', icon: 'text-brand-600', Icon: Info },
    success: { box: 'border-emerald-200 bg-emerald-50 text-emerald-900', icon: 'text-emerald-600', Icon: CheckCircle2 },
    warning: { box: 'border-amber-200 bg-amber-50 text-amber-900', icon: 'text-amber-600', Icon: AlertTriangle },
    danger: { box: 'border-red-200 bg-red-50 text-red-800', icon: 'text-red-600', Icon: XCircle },
} as const;

interface NoticeProps {
    tone?: NoticeTone;
    title?: ReactNode;
    children?: ReactNode;
    action?: ReactNode;
    className?: string;
}

export const Notice = ({ tone = 'info', title, children, action, className = '' }: NoticeProps) => {
    const { box, icon, Icon } = TONES[tone];
    return (
        <div role={tone === 'danger' ? 'alert' : 'status'} className={`flex flex-wrap items-start gap-3 rounded-lg border px-4 py-3 text-sm ${box} ${className}`}>
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${icon}`} aria-hidden="true" />
            <div className="min-w-0 flex-1 leading-relaxed">
                {title && <p className="font-semibold">{title}</p>}
                {children && <div className="break-words">{children}</div>}
            </div>
            {action && <div className="w-full shrink-0 pl-7 sm:w-auto sm:pl-0">{action}</div>}
        </div>
    );
};
