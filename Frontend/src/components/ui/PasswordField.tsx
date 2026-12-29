/** Champ mot de passe avec bouton afficher / masquer. */
import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Eye, EyeOff, type LucideIcon } from 'lucide-react';

interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
    label: string;
    hint?: ReactNode;
    /** Affiche une icône à gauche et agrandit le champ (écrans de connexion). */
    icon?: LucideIcon;
}

export const PasswordField = ({ label, hint, icon: Icon, id, className = '', ...props }: PasswordFieldProps) => {
    const generatedId = useId();
    const fieldId = id ?? generatedId;
    const [visible, setVisible] = useState(false);
    return (
        <div>
            <label htmlFor={fieldId} className="field-label">{label}</label>
            <div className="relative">
                {Icon && <Icon className="pointer-events-none absolute left-3.5 top-1/2 h-[1.1rem] w-[1.1rem] -translate-y-1/2 text-gray-400" aria-hidden="true" />}
                <input id={fieldId} type={visible ? 'text' : 'password'} className={`field pr-11 ${Icon ? 'min-h-12 pl-11 text-base' : ''} ${className}`} {...props} />
                <button
                    type="button"
                    onClick={() => setVisible(!visible)}
                    aria-label={visible ? 'Masquer la saisie' : 'Afficher la saisie'}
                    className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-lg text-gray-500 hover:text-gray-900"
                >
                    {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
            </div>
            {hint}
        </div>
    );
};
