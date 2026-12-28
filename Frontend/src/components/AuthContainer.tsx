/** Écran de connexion / inscription : la marque d'un côté, le formulaire de l'autre. */
import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import logoDark from '../assets/logo_pour_fond_noir.png';

interface AuthContainerProps {
    title: string;
    description: string;
    children: ReactNode;
    footer: ReactNode;
}

/** Aperçu schématique des trois formats produits, aux proportions réelles. */
const FormatPreview = () => (
    <div className="flex items-end gap-5" aria-hidden="true">
        {[
            { label: '9:16', size: 'h-64 w-36', logo: 'h-9 w-9 top-5' },
            { label: '1:1', size: 'h-40 w-40', logo: 'h-7 w-7 top-4' },
            { label: '16:9', size: 'h-28 w-[12.5rem]', logo: 'h-6 w-6 top-3' },
        ].map(({ label, size, logo }) => (
            <figure key={label}>
                <div className={`relative overflow-hidden rounded-lg border border-ink-line bg-ink-soft ${size}`}>
                    <img src={logoDark} alt="" className={`absolute left-1/2 -translate-x-1/2 object-contain ${logo}`} />
                    <div className="absolute inset-x-0 bottom-[30%] flex flex-col items-center gap-1.5">
                        <span className="h-1.5 w-3/5 rounded-full bg-white/80" />
                        <span className="h-1.5 w-2/5 rounded-full bg-white/80" />
                    </div>
                    <div className="absolute inset-x-0 bottom-[12%] flex h-4 items-center justify-center gap-[3px]">
                        {[5, 9, 14, 8, 16, 11, 6, 13, 7, 10, 4].map((height, index) => (
                            <span key={index} className="w-[3px] rounded-full bg-brand-400" style={{ height }} />
                        ))}
                    </div>
                </div>
                <figcaption className="mt-2 text-xs text-gray-400">{label}</figcaption>
            </figure>
        ))}
    </div>
);

const AuthContainer = ({ title, description, children, footer }: AuthContainerProps) => (
    <div className="flex min-h-screen bg-white">
        <aside className="hidden w-[46%] max-w-3xl flex-col justify-between bg-ink p-12 lg:flex">
            <img src={logoDark} alt="MegaSoft" className="h-28 w-28 object-contain object-left" />
            <div>
                <p className="mb-10 max-w-md text-3xl font-semibold leading-tight text-white">
                    Une idée, et vos vidéos sont prêtes pour chaque réseau.
                </p>
                <FormatPreview />
            </div>
            <p className="text-sm text-gray-400">MS IA-communication, par MegaSoft</p>
        </aside>

        <main className="flex flex-1 flex-col items-center justify-center px-5 py-10 sm:px-10">
            <div className="w-full max-w-sm">
                <span className="mb-8 inline-flex rounded-xl bg-ink p-2 lg:hidden">
                    <img src={logoDark} alt="MegaSoft" className="h-14 w-14 object-contain" />
                </span>
                <h1 className="text-2xl font-bold tracking-tight text-gray-900">{title}</h1>
                <p className="mt-1.5 text-sm text-gray-500">{description}</p>
                <div className="mt-8">{children}</div>
                <p className="mt-6 text-sm text-gray-600">{footer}</p>
                <p className="mt-12 flex gap-4 text-xs text-gray-500">
                    <Link to="/privacy" className="hover:text-gray-900 hover:underline">Confidentialité</Link>
                    <Link to="/terms" className="hover:text-gray-900 hover:underline">Conditions d'utilisation</Link>
                </p>
            </div>
        </main>
    </div>
);

export default AuthContainer;
