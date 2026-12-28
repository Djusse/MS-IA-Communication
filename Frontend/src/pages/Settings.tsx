/** Paramètres de l'utilisateur. L'onglet ouvert est conservé dans l'adresse (?tab=). */
import { useSearchParams } from 'react-router-dom';
import { AccountSettings } from '../components/settings/AccountSettings';
import { ServicesSettings } from '../components/settings/ServicesSettings';
import { VideoSettings } from '../components/settings/VideoSettings';
import { PageHeader } from '../components/ui/PageHeader';

const TABS = [
    { id: 'account', label: 'Mon compte' },
    { id: 'quality', label: 'Qualité vidéo' },
    { id: 'publication', label: 'Publication' },
    { id: 'services', label: 'Services et clés' },
] as const;

const Settings = () => {
    const [params, setParams] = useSearchParams();
    const active = TABS.find(({ id }) => id === params.get('tab'))?.id ?? 'account';

    return (
        <div className="mx-auto max-w-4xl">
            <PageHeader title="Paramètres" />
            <nav aria-label="Sections des paramètres" className="no-scrollbar mb-6 flex gap-6 overflow-x-auto border-b border-gray-200">
                {TABS.map(({ id, label }) => (
                    <button
                        key={id}
                        type="button"
                        aria-current={id === active ? 'page' : undefined}
                        onClick={() => setParams({ tab: id }, { replace: true })}
                        className={`-mb-px whitespace-nowrap border-b-2 pb-3 text-sm font-semibold ${id === active ? 'border-brand-600 text-brand-700' : 'border-transparent text-gray-500 hover:text-gray-900'}`}
                    >
                        {label}
                    </button>
                ))}
            </nav>
            <div className="space-y-6">
                {active === 'account' && <AccountSettings />}
                {(active === 'quality' || active === 'publication') && <VideoSettings show={active} />}
                {active === 'services' && <ServicesSettings />}
            </div>
        </div>
    );
};

export default Settings;
