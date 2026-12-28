/** Liste des règles de mot de passe, cochées au fil de la saisie. */
import { Check } from 'lucide-react';
import { PASSWORD_RULES } from '../../utils/password';

export const PasswordRules = ({ value }: { value: string }) => (
    <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="Le mot de passe doit contenir">
        {PASSWORD_RULES.map(({ label, test }) => {
            const ok = test(value);
            return (
                <li key={label} className={`inline-flex items-center gap-1 ${ok ? 'text-emerald-700' : 'text-gray-500'}`}>
                    <Check className={`h-3 w-3 ${ok ? '' : 'opacity-30'}`} aria-hidden="true" />
                    {label}
                </li>
            );
        })}
    </ul>
);
