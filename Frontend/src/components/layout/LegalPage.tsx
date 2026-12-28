/** Mise en page des textes légaux, accessible sans être connecté. */
import { Link } from 'react-router-dom';
import logo from '../../assets/logo_pour_fond_blanc.png';

interface LegalPageProps {
    title: string;
    updatedAt: string;
    sections: Array<{ title: string; content: string }>;
}

const LegalPage = ({ title, updatedAt, sections }: LegalPageProps) => (
    <div className="min-h-screen bg-white">
        <header className="border-b border-gray-200">
            <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
                <img src={logo} alt="MegaSoft" className="h-14 w-14 object-contain" />
                <Link to="/" className="text-sm font-medium text-primary hover:underline">Retour à l'application</Link>
            </div>
        </header>
        <main className="mx-auto max-w-3xl px-5 py-12">
            <h1 className="text-3xl font-bold tracking-tight text-gray-900">{title}</h1>
            <p className="mt-2 text-sm text-gray-500">Dernière mise à jour : {updatedAt}</p>
            <div className="mt-10 space-y-9">
                {sections.map((section) => (
                    <section key={section.title}>
                        <h2 className="text-lg font-semibold text-gray-900">{section.title}</h2>
                        <p className="mt-2 whitespace-pre-line leading-relaxed text-gray-600">
                            {section.content.replace(/\n[ \t]+/g, '\n')}
                        </p>
                    </section>
                ))}
            </div>
        </main>
    </div>
);

export default LegalPage;
