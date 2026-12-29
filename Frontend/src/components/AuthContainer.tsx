/** Écran de connexion / inscription : le formulaire au centre, sur les rubans bleus de la marque. */
import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import ribbons from '../assets/connexion/rubans.svg';
import logo from '../assets/logo_pour_fond_blanc.png';

interface AuthContainerProps {
    title: string;
    description: string;
    children: ReactNode;
    footer: ReactNode;
}

const AuthContainer = ({ title, description, children, footer }: AuthContainerProps) => (
    <div className="relative isolate flex min-h-screen flex-col items-center bg-[#0b2747] px-4 py-6 sm:py-10">
        <img src={ribbons} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover" />
        <main className="my-auto w-full max-w-[29rem] rounded-3xl bg-white px-6 py-9 shadow-[0_50px_100px_-20px_rgba(3,16,32,0.7)] sm:px-11">
            <img src={logo} alt="MegaSoft" className="mx-auto h-24 w-24 object-contain sm:h-28 sm:w-28" />
            <h1 className="mt-4 text-center text-3xl font-bold tracking-tight text-gray-900">{title}</h1>
            <p className="mt-2 text-center text-base text-gray-600">{description}</p>
            <div className="mt-7">{children}</div>
            <p className="mt-6 text-center text-sm text-gray-600">{footer}</p>
        </main>
        <p className="mt-6 flex justify-center gap-6 text-sm text-white">
            <Link to="/privacy" className="hover:underline">Confidentialité</Link>
            <Link to="/terms" className="hover:underline">Conditions d’utilisation</Link>
        </p>
    </div>
);

export default AuthContainer;
