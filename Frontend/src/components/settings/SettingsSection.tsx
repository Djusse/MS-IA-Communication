/** Bloc d'une page de paramètres : titre, explication, contenu et actions. */
import { type ReactNode } from 'react';

interface SettingsSectionProps {
    title: string;
    description?: ReactNode;
    children: ReactNode;
}

export const SettingsSection = ({ title, description, children }: SettingsSectionProps) => (
    <section className="panel p-5 sm:p-6">
        <h2 className="text-base font-semibold text-gray-900">{title}</h2>
        {description && <p className="mt-1 max-w-2xl text-sm leading-relaxed text-gray-500">{description}</p>}
        <div className="mt-5">{children}</div>
    </section>
);
