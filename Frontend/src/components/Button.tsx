/**
 * Bouton de l'application.
 *
 * Un seul composant pour toutes les actions : la hiérarchie passe par la
 * variante (une seule action « primary » par zone), la densité par la taille.
 */
import { type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    children: ReactNode;
    variant?: ButtonVariant;
    size?: ButtonSize;
    /** Affiche un indicateur d'attente et bloque les clics. */
    loading?: boolean;
    /** Texte affiché pendant le chargement (par défaut, le libellé reste). */
    loadingText?: string;
    fullWidth?: boolean;
}

const VARIANTS: Record<ButtonVariant, string> = {
    primary: 'bg-primary text-white hover:bg-primary-hover',
    secondary: 'bg-brand-50 text-brand-700 hover:bg-brand-100',
    outline: 'border border-gray-300 bg-white text-gray-700 hover:border-gray-400 hover:bg-gray-50',
    ghost: 'text-gray-600 hover:bg-gray-100 hover:text-gray-900',
    danger: 'bg-red-600 text-white hover:bg-red-700',
};

const SIZES: Record<ButtonSize, string> = {
    sm: 'min-h-8 px-3 py-1.5 text-sm',
    md: 'min-h-10 px-4 py-2 text-sm',
    lg: 'min-h-12 px-5 py-3 text-base',
};

const Button = ({
    children,
    variant = 'primary',
    size = 'md',
    loading = false,
    loadingText,
    fullWidth = false,
    disabled,
    className = '',
    ...props
}: ButtonProps) => (
    <button
        className={[
            'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors',
            'disabled:cursor-not-allowed disabled:opacity-60',
            VARIANTS[variant],
            SIZES[size],
            fullWidth ? 'w-full' : '',
            className,
        ].filter(Boolean).join(' ')}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
    >
        {loading && <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />}
        {loading ? loadingText ?? children : children}
    </button>
);

export default Button;
