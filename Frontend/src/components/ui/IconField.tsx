/** Champ de saisie avec une icône à gauche. */
import { useId, type InputHTMLAttributes } from 'react';
import type { LucideIcon } from 'lucide-react';

interface IconFieldProps extends InputHTMLAttributes<HTMLInputElement> {
    label: string;
    icon: LucideIcon;
}

export const IconField = ({ label, icon: Icon, id, className = '', ...props }: IconFieldProps) => {
    const generatedId = useId();
    const fieldId = id ?? generatedId;
    return (
        <div>
            <label htmlFor={fieldId} className="field-label">{label}</label>
            <div className="relative">
                <Icon className="pointer-events-none absolute left-3.5 top-1/2 h-[1.1rem] w-[1.1rem] -translate-y-1/2 text-gray-400" aria-hidden="true" />
                <input id={fieldId} className={`field min-h-12 pl-11 text-base ${className}`} {...props} />
            </div>
        </div>
    );
};
