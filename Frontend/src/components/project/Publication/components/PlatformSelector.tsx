import { Link } from 'react-router-dom';
import { PlatformIcon, platformLabel } from '../../../ui/PlatformIcon';
import type { SocialPlatform } from '../hooks/useSocialPlatforms';

interface PlatformSelectorProps {
    platforms: SocialPlatform[] | null;
    onToggle: (id: string, enabled: boolean) => void;
    disabled: boolean;
}

const PlatformSelector = ({ platforms, onToggle, disabled }: PlatformSelectorProps) => (
    <section className="panel">
        <h2 className="px-5 pt-5 font-semibold text-gray-900 sm:px-6">Où publier</h2>
        <ul className="mt-3 divide-y divide-gray-200">
            {!platforms && <li className="px-6 py-8 text-center text-sm text-gray-500" role="status">Vérification de vos comptes</li>}
            {platforms?.map(({ id, connected, accountName, reason, enabled }) => (
                <li key={id} className="flex items-center gap-4 px-5 py-3.5 sm:px-6">
                    <PlatformIcon platform={id} className="h-5 w-5" />
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-gray-900">{platformLabel(id)}</p>
                        <p className="truncate text-sm text-gray-500" title={reason ?? undefined}>
                            {connected ? accountName ?? 'Connecté' : reason ?? 'Non connecté'}
                        </p>
                    </div>
                    {connected ? (
                        <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            aria-label={`Publier sur ${platformLabel(id)}`}
                            onClick={() => onToggle(id, !enabled)}
                            disabled={disabled}
                            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${enabled ? 'bg-primary' : 'bg-gray-300'}`}
                        >
                            <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-5' : ''}`} />
                        </button>
                    ) : (
                        <Link to="/social" className="shrink-0 rounded-lg px-3 py-1.5 text-sm font-semibold text-primary hover:bg-brand-50">
                            {accountName ? 'Vérifier' : 'Connecter'}
                        </Link>
                    )}
                </li>
            ))}
        </ul>
    </section>
);

export default PlatformSelector;
