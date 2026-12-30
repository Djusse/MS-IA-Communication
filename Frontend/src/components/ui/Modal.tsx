/**
 * Fenêtre modale : fermeture par Échap ou clic extérieur, focus placé dans la
 * fenêtre puis rendu à l'élément d'origine, défilement de la page bloqué.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import Button from '../Button';

interface ModalProps {
    title: string;
    description?: ReactNode;
    children?: ReactNode;
    footer?: ReactNode;
    onClose: () => void;
    /** Empêche la fermeture pendant une opération en cours. */
    locked?: boolean;
    size?: 'sm' | 'md' | 'lg';
}

const WIDTHS = { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl' };

export const Modal = ({ title, description, children, footer, onClose, locked = false, size = 'sm' }: ModalProps) => {
    const panelRef = useRef<HTMLDivElement>(null);
    const titleId = useId();

    useEffect(() => {
        const previous = document.activeElement as HTMLElement | null;
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const target = panelRef.current?.querySelector<HTMLElement>('[autofocus], input, select, textarea');
        (target ?? panelRef.current)?.focus();
        return () => {
            document.body.style.overflow = overflow;
            previous?.focus?.();
        };
    }, []);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !locked) onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [locked, onClose]);

    return createPortal(
        <div
            className="fixed inset-0 z-50 flex animate-fadeIn items-end justify-center bg-ink/50 sm:items-center sm:p-6"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget && !locked) onClose();
            }}
        >
            <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                className={`flex max-h-[92vh] w-full animate-slideUp flex-col rounded-t-2xl bg-white shadow-pop outline-none sm:rounded-xl ${WIDTHS[size]}`}
            >
                <div className="flex items-start justify-between gap-4 px-6 pt-5">
                    <div className="min-w-0">
                        <h2 id={titleId} className="text-lg font-semibold text-gray-900">{title}</h2>
                        {description && <p className="mt-1 text-sm leading-relaxed text-gray-500">{description}</p>}
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={locked}
                        aria-label="Fermer"
                        className="-mr-2 rounded-lg p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>
                {children && <div className="overflow-y-auto px-6 py-5">{children}</div>}
                {footer && (
                    <div className="mt-auto flex flex-wrap justify-end gap-2 border-t border-gray-200 px-6 py-4">{footer}</div>
                )}
            </div>
        </div>,
        document.body,
    );
};

interface ConfirmDialogProps {
    title: string;
    description: ReactNode;
    confirmLabel: string;
    onConfirm: () => void;
    onClose: () => void;
    loading?: boolean;
    danger?: boolean;
    /** À changer quand l'action elle-même est une annulation. */
    cancelLabel?: string;
    children?: ReactNode;
}

export const ConfirmDialog = ({
    title, description, confirmLabel, onConfirm, onClose, loading = false, danger = true, cancelLabel = 'Annuler', children,
}: ConfirmDialogProps) => (
    <Modal
        title={title}
        description={description}
        onClose={onClose}
        locked={loading}
        footer={(
            <>
                <Button variant="outline" onClick={onClose} disabled={loading}>{cancelLabel}</Button>
                <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>{confirmLabel}</Button>
            </>
        )}
    >
        {children}
    </Modal>
);
