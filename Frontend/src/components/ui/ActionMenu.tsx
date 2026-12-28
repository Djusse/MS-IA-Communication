/**
 * Menu d'actions (« … »). Il est rendu hors du tableau, à une position calculée :
 * il n'est donc jamais coupé par une zone de défilement.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal, type LucideIcon } from 'lucide-react';

export interface MenuAction {
    label: string;
    icon: LucideIcon;
    onSelect: () => void;
    danger?: boolean;
    disabled?: boolean;
}

export const ActionMenu = ({ label, actions }: { label: string; actions: MenuAction[] }) => {
    const [open, setOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        const button = buttonRef.current;
        const menu = menuRef.current;
        if (!open || !button || !menu) return undefined;
        const anchor = button.getBoundingClientRect();
        const { offsetHeight: height, offsetWidth: width } = menu;
        const below = anchor.bottom + 6 + height <= window.innerHeight - 8;
        menu.style.top = `${below ? anchor.bottom + 6 : Math.max(8, anchor.top - 6 - height)}px`;
        menu.style.left = `${Math.max(8, anchor.right - width)}px`;
        menu.querySelector('button')?.focus();

        const close = () => setOpen(false);
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            close();
            button.focus();
        };
        window.addEventListener('scroll', close, true);
        window.addEventListener('resize', close);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('scroll', close, true);
            window.removeEventListener('resize', close);
            window.removeEventListener('keydown', onKey);
        };
    }, [open]);

    return (
        <span onClick={(event) => event.stopPropagation()}>
            <button
                ref={buttonRef}
                type="button"
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                className="rounded-lg p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
            >
                <MoreHorizontal className="h-5 w-5" />
            </button>
            {open && createPortal(
                <div className="fixed inset-0 z-50" onClick={(event) => { event.stopPropagation(); setOpen(false); }}>
                    <div ref={menuRef} role="menu" className="menu fixed w-56 animate-fadeIn" onClick={(event) => event.stopPropagation()}>
                        {actions.map(({ label: text, icon: Icon, onSelect, danger, disabled }) => (
                            <button
                                key={text}
                                type="button"
                                role="menuitem"
                                disabled={disabled}
                                onClick={() => { setOpen(false); onSelect(); }}
                                className={`menu-item disabled:opacity-50 ${danger ? 'text-red-700 hover:bg-red-50' : ''}`}
                            >
                                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                                {text}
                            </button>
                        ))}
                    </div>
                </div>,
                document.body,
            )}
        </span>
    );
};
