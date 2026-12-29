/** Écran de connexion / inscription : des vidéos produites par l'application, et le formulaire. */
import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import landscape from '../assets/connexion/apercu-landscape.webp';
import portrait from '../assets/connexion/apercu-portrait.webp';
import square from '../assets/connexion/apercu-square.webp';
import backdrop from '../assets/connexion/fond.webp';
import logoLight from '../assets/logo_pour_fond_blanc.png';
import logoDark from '../assets/logo_pour_fond_noir.png';
import { PlatformIcon } from './ui/PlatformIcon';

interface AuthContainerProps {
    title: string;
    description: string;
    children: ReactNode;
    footer: ReactNode;
}

/** Une vidéo en cours de lecture. Les images sortent du moteur de l'application. */
const Clip = ({ image, network, className, delay }: { image: string; network: string; className: string; delay: string }) => (
    <figure className={`absolute overflow-hidden rounded-[0.9rem] bg-ink shadow-[0_30px_60px_-15px_rgba(0,0,0,0.75)] ring-1 ring-white/20 ${className}`}>
        <img src={image} alt="" className="block w-full" />
        <span className="absolute left-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-pop">
            <PlatformIcon platform={network} className="h-4 w-4" />
        </span>
        <span className="absolute inset-x-3 bottom-2.5 h-1 overflow-hidden rounded-full bg-gray-400/40">
            <span className="auth-progress block h-full origin-left rounded-full bg-brand-400" style={{ animationDelay: delay }} />
        </span>
    </figure>
);

const AuthContainer = ({ title, description, children, footer }: AuthContainerProps) => (
    <div className="relative min-h-screen bg-[#020814] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(27rem,34rem)]">
        <img src={backdrop} alt="" className="absolute inset-0 h-full w-full object-cover" />

        <aside className="relative hidden min-h-screen flex-col px-10 py-10 lg:flex xl:px-16">
            <div className="flex flex-1 items-center justify-center" aria-hidden="true">
                <div className="relative aspect-[10/9] w-full max-w-[min(44rem,72vh)]">
                    <Clip image={landscape} network="youtube" delay="-4s" className="left-0 top-[4%] w-[72%]" />
                    <Clip image={square} network="facebook" delay="-9s" className="bottom-[2%] left-[7%] w-[45%]" />
                    <Clip image={portrait} network="tiktok" delay="0s" className="right-0 top-[13%] w-[43%]" />
                </div>
            </div>
            <div className="mt-8">
                <p className="max-w-xl text-3xl font-bold leading-[1.12] tracking-tight text-white xl:text-[2.6rem]">
                    Une idée, et vos vidéos sont prêtes pour chaque réseau.
                </p>
                <p className="mt-3 max-w-lg text-base text-brand-200">
                    Script, voix off, sous-titres et logo : tout est assemblé pour TikTok, Facebook, YouTube et LinkedIn.
                </p>
            </div>
        </aside>

        <main className="relative flex min-h-screen flex-col lg:p-4">
            <div className="flex justify-center px-5 pb-8 pt-10 lg:hidden">
                <img src={logoDark} alt="MegaSoft" className="h-24 w-24 object-contain" />
            </div>
            <div className="flex flex-1 flex-col rounded-t-3xl bg-white px-6 py-9 shadow-pop sm:px-12 lg:rounded-3xl lg:py-10">
                <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center">
                    <img src={logoLight} alt="MegaSoft" className="mb-8 hidden h-24 w-24 object-contain object-left lg:block" />
                    <h1 className="text-3xl font-bold tracking-tight text-gray-900">{title}</h1>
                    <p className="mt-2 text-base text-gray-600">{description}</p>
                    <div className="mt-8">{children}</div>
                    <p className="mt-7 text-center text-sm text-gray-600">{footer}</p>
                </div>
                <p className="mx-auto mt-10 flex w-full max-w-sm flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-gray-500">
                    <span>MS IA-communication</span>
                    <Link to="/privacy" className="hover:text-gray-900 hover:underline">Confidentialité</Link>
                    <Link to="/terms" className="hover:text-gray-900 hover:underline">Conditions d’utilisation</Link>
                </p>
            </div>
        </main>
    </div>
);

export default AuthContainer;
