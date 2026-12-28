/** Un réseau relié par Zernio : connexion en un clic, choix du compte ou de la page si besoin. */
import { useState } from 'react';
import { CheckCheck, RefreshCw, Unplug, UserPlus } from 'lucide-react';
import {
    attachZernioAccount, detachZernioNetwork, getZernioConnectUrl, getZernioOverview, refreshZernioNetwork,
    type AttachResult, type ZernioNetwork, type ZernioOverview, type ZernioPage, type ZernioPlatform,
} from '../../api/zernio';
import { openAuthPopup } from '../../utils/authPopup';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import { ActionMenu } from '../ui/ActionMenu';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { PlatformIcon, platformLabel } from '../ui/PlatformIcon';
import { StatusPill } from '../ui/StatusPill';
import { useToast } from '../ui/toastContext';
import ZernioTestDialog from './ZernioTestDialog';

interface ZernioNetworkRowProps {
    platform: ZernioPlatform;
    network: ZernioNetwork;
    onChange: (overview: ZernioOverview) => void;
}

const HINTS: Record<ZernioPlatform, string> = {
    tiktok: 'Vos vidéos verticales partent sur ce compte.',
    linkedin: 'Vidéos et messages partent sur votre page entreprise.',
};

const ZernioNetworkRow = ({ platform, network, onChange }: ZernioNetworkRowProps) => {
    const notify = useToast();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [choosingAccount, setChoosingAccount] = useState(false);
    const [pages, setPages] = useState<{ accountId: string; list: ZernioPage[] } | null>(null);
    const [testing, setTesting] = useState(false);
    const [confirmDetach, setConfirmDetach] = useState(false);

    const { connection, ready, reason } = network;
    const accounts = network.available_accounts.filter(({ usable }) => usable);
    const label = platformLabel(platform);

    const run = async (task: () => Promise<void>, fallback: string) => {
        setBusy(true);
        setError(null);
        try {
            await task();
        } catch (failure) {
            setError(errorMessage(failure, fallback));
        } finally {
            setBusy(false);
        }
    };

    const applyAttach = (result: AttachResult) => {
        setChoosingAccount(result.status === 'choose_account');
        setPages(result.status === 'choose_page' ? { accountId: result.account_id, list: result.pages } : null);
        if (result.status !== 'choose_page') onChange(result.overview);
        if (result.status === 'connected') notify(`${label} est connecté.`);
    };

    const attach = (choice: { account_id?: string; organization_urn?: string }) =>
        run(async () => applyAttach(await attachZernioAccount(platform, choice)), 'Ce compte n’a pas pu être connecté.');

    const authorize = () => run(async () => {
        const outcome = await openAuthPopup(() => getZernioConnectUrl(platform));
        if (outcome && !outcome.ok) throw new Error(outcome.message);

        // Fenêtre fermée à la main : l'autorisation a pu aboutir malgré tout.
        const overview = await getZernioOverview();
        onChange(overview);
        const known = new Set(network.available_accounts.map(({ id }) => id));
        const added = overview.networks[platform].available_accounts.find(({ id }) => !known.has(id));
        if (!outcome && !added) throw new Error('La fenêtre a été fermée avant la fin. Relancez la connexion quand vous voulez.');
        const target = overview.networks[platform].available_accounts.find(({ id }) => id === outcome?.accountId) ?? added;
        applyAttach(await attachZernioAccount(platform, target ? { account_id: target.id } : {}));
    }, 'La connexion n’a pas abouti.');

    const handleConnect = () => {
        if (accounts.length > 1) setChoosingAccount(true);
        else void (accounts.length === 1 ? attach({ account_id: accounts[0].id }) : authorize());
    };

    return (
        <li className="px-5 py-5 sm:px-6">
            <div className="flex flex-wrap items-center gap-4">
                <PlatformIcon platform={platform} className="h-7 w-7" />
                <div className="min-w-0 flex-1">
                    <p className="font-semibold text-gray-900">{connection?.name ?? label}</p>
                    <p className="text-sm text-gray-500">
                        {connection ? [label, connection.detail].filter(Boolean).join(', ') : HINTS[platform]}
                    </p>
                </div>
                {connection ? (
                    <div className="flex items-center gap-2">
                        <StatusPill tone={ready ? 'success' : 'warning'}>{ready ? 'Prêt à publier' : 'À vérifier'}</StatusPill>
                        <ActionMenu
                            label={`Actions ${label}`}
                            actions={[
                                { label: 'Tester sans publier', icon: CheckCheck, onSelect: () => setTesting(true) },
                                {
                                    label: 'Vérifier les droits',
                                    icon: RefreshCw,
                                    onSelect: () => void run(async () => {
                                        onChange(await refreshZernioNetwork(platform));
                                        notify('Droits vérifiés.');
                                    }, 'Les droits n’ont pas pu être vérifiés.'),
                                },
                                { label: 'Changer de compte', icon: UserPlus, onSelect: () => (accounts.length ? setChoosingAccount(true) : void authorize()) },
                                { label: 'Déconnecter', icon: Unplug, danger: true, onSelect: () => setConfirmDetach(true) },
                            ]}
                        />
                    </div>
                ) : (
                    <Button onClick={handleConnect} loading={busy} loadingText="Connexion en cours…">
                        {accounts.length === 1 ? `Utiliser ${accounts[0].name}` : `Connecter ${label}`}
                    </Button>
                )}
            </div>
            {connection && !ready && reason && <Notice tone="warning" className="mt-4">{reason}</Notice>}
            {error && <Notice tone="danger" className="mt-4">{error}</Notice>}

            {choosingAccount && (
                <Modal title={`Choisir le compte ${label}`} description="Ces comptes sont déjà autorisés dans Zernio." onClose={() => setChoosingAccount(false)} locked={busy}>
                    <ul className="space-y-2">
                        {accounts.map((account) => (
                            <li key={account.id}>
                                <button type="button" disabled={busy} onClick={() => void attach({ account_id: account.id })} className="flex w-full items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-left transition-colors hover:border-brand-500 hover:bg-brand-50">
                                    {account.picture
                                        ? <img src={account.picture} alt="" className="h-9 w-9 rounded-full object-cover" />
                                        : <PlatformIcon platform={platform} className="h-5 w-5" />}
                                    <span className="min-w-0">
                                        <span className="block truncate font-medium text-gray-900">{account.name}</span>
                                        {account.username && account.username !== account.name && <span className="block truncate text-sm text-gray-500">@{account.username.replace(/^@/, '')}</span>}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                    <Button variant="ghost" className="mt-4" disabled={busy} onClick={() => { setChoosingAccount(false); void authorize(); }}>
                        <UserPlus className="h-4 w-4" aria-hidden="true" /> Autoriser un autre compte
                    </Button>
                </Modal>
            )}
            {pages && (
                <Modal title="Choisir la page LinkedIn" description="Vos publications partiront au nom de cette page." onClose={() => setPages(null)} locked={busy}>
                    <ul className="space-y-2">
                        {pages.list.map((page) => (
                            <li key={page.urn}>
                                <button type="button" disabled={busy} onClick={() => void attach({ account_id: pages.accountId, organization_urn: page.urn })} className="w-full rounded-lg border border-gray-200 px-4 py-3 text-left font-medium text-gray-900 transition-colors hover:border-brand-500 hover:bg-brand-50">
                                    {page.name}
                                </button>
                            </li>
                        ))}
                    </ul>
                </Modal>
            )}
            {testing && <ZernioTestDialog platform={platform} onClose={() => setTesting(false)} />}
            {confirmDetach && (
                <ConfirmDialog
                    title={`Déconnecter ${label} ?`}
                    description="L’application ne publiera plus sur ce compte. Il reste autorisé dans Zernio : vous pourrez le reconnecter en un clic."
                    confirmLabel="Déconnecter"
                    loading={busy}
                    onClose={() => setConfirmDetach(false)}
                    onConfirm={() => void run(async () => {
                        onChange(await detachZernioNetwork(platform));
                        setConfirmDetach(false);
                    }, 'Le compte n’a pas pu être déconnecté.')}
                />
            )}
        </li>
    );
};

export default ZernioNetworkRow;
