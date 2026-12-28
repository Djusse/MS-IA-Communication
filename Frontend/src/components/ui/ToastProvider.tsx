/** Messages brefs en bas de l'écran. Les erreurs restent affichées plus longtemps. */
import { useCallback, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { ToastContext, type Notify, type ToastTone } from './toastContext';

interface Toast {
    id: number;
    message: string;
    tone: ToastTone;
}

const ICONS = { success: CheckCircle2, error: AlertCircle, info: Info };
const COLORS = { success: 'text-emerald-400', error: 'text-red-400', info: 'text-brand-300' };
let nextId = 1;

export const ToastProvider = ({ children }: { children: ReactNode }) => {
    const [toasts, setToasts] = useState<Toast[]>([]);

    const dismiss = useCallback((id: number) => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
    }, []);

    const notify = useCallback<Notify>((message, tone = 'success') => {
        const id = nextId++;
        setToasts((current) => [...current.slice(-2), { id, message, tone }]);
        window.setTimeout(() => dismiss(id), tone === 'error' ? 8000 : 4000);
    }, [dismiss]);

    return (
        <ToastContext.Provider value={notify}>
            {children}
            <div
                className="pointer-events-none fixed inset-x-4 bottom-4 z-[60] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-6 sm:items-end"
                aria-live="polite"
            >
                {toasts.map(({ id, message, tone }) => {
                    const Icon = ICONS[tone];
                    return (
                        <div
                            key={id}
                            role={tone === 'error' ? 'alert' : 'status'}
                            className="pointer-events-auto flex w-full max-w-sm animate-slideUp items-start gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-pop"
                        >
                            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${COLORS[tone]}`} aria-hidden="true" />
                            <span className="min-w-0 flex-1 break-words leading-snug">{message}</span>
                            <button type="button" onClick={() => dismiss(id)} aria-label="Fermer le message" className="rounded text-gray-400 hover:text-white">
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                    );
                })}
            </div>
        </ToastContext.Provider>
    );
};
