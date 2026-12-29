/** Réseaux reliés directement, sans Zernio. */
import { useCallback, useEffect, useState } from 'react';
import { disconnectSocial, getSocialConnections, initiateOAuth } from '../../api/social';
import type { SocialConnection } from '../../types/social';
import { openAuthPopup, savePendingOAuth } from '../../utils/authPopup';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import ReturnAddress from './ReturnAddress';
import { ConfirmDialog } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { PlatformIcon, platformLabel } from '../ui/PlatformIcon';
import { StatusPill } from '../ui/StatusPill';
import { useToast } from '../ui/toastContext';

const NETWORKS = [
    { id: 'youtube', hint: 'Vidéos publiées sur votre chaîne.' },
    { id: 'facebook', hint: 'Vidéos publiées sur votre page.' },
    { id: 'instagram', hint: 'Compte professionnel relié à une page Facebook. La publication n’est pas encore proposée.' },
];

const OAuthSection = () => {
    const notify = useToast();
    const [connections, setConnections] = useState<SocialConnection[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pending, setPending] = useState<string | null>(null);
    /** Fenêtre refermée sans connexion : le réseau a souvent refusé l'adresse de retour. */
    const [unfinished, setUnfinished] = useState<{ provider: string; address: string } | null>(null);
    const [toDisconnect, setToDisconnect] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            setConnections(await getSocialConnections());
        } catch (failure) {
            setConnections([]);
            setError(errorMessage(failure, 'Les connexions n’ont pas pu être chargées.'));
        }
    }, []);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- l'état change après la réponse réseau
        void load();
    }, [load]);

    const handleConnect = async (provider: string) => {
        setPending(provider);
        setError(null);
        setUnfinished(null);
        let address: string | null = null;
        try {
            const outcome = await openAuthPopup(async () => {
                const { auth_url: url, state, code_verifier: codeVerifier } = await initiateOAuth(provider);
                savePendingOAuth({ provider, state, codeVerifier });
                address = new URL(url).searchParams.get('redirect_uri');
                return url;
            });
            if (outcome && !outcome.ok) throw new Error(outcome.message);
            await load();
            if (!outcome && address) setUnfinished({ provider, address });
            if (outcome) notify(`${platformLabel(provider)} est connecté.`);
        } catch (failure) {
            setError(`${platformLabel(provider)} : ${errorMessage(failure, 'la connexion n’a pas abouti.')}`);
        } finally {
            setPending(null);
        }
    };

    const handleDisconnect = async () => {
        if (!toDisconnect) return;
        setPending(toDisconnect);
        try {
            await disconnectSocial(toDisconnect);
            await load();
        } catch (failure) {
            notify(errorMessage(failure, 'Le compte n’a pas pu être déconnecté.'), 'error');
        } finally {
            setPending(null);
            setToDisconnect(null);
        }
    };

    return (
        <section className="panel" aria-labelledby="oauth-title">
            <div className="border-b border-gray-200 px-5 py-5 sm:px-6">
                <h2 id="oauth-title" className="text-lg font-semibold text-gray-900">Autres réseaux</h2>
                <p className="mt-0.5 text-sm text-gray-500">Connexion directe avec votre compte.</p>
            </div>
            {error && <Notice tone="danger" className="m-5">{error}</Notice>}
            {unfinished && (
                <Notice tone="warning" className="m-5" title={`${platformLabel(unfinished.provider)} n’est pas encore connecté`}>
                    <p className="mb-3">Si la fenêtre affichait « redirect_uri_mismatch » ou « URL bloquée », le réseau ne connaît pas encore l’adresse de votre site.</p>
                    <ReturnAddress network={unfinished.provider} address={unfinished.address} />
                </Notice>
            )}
            <ul className="divide-y divide-gray-200">
                {NETWORKS.map(({ id, hint }) => {
                    const connection = connections?.find(({ provider }) => provider === id);
                    const isActive = connection?.connection_status === 'CONNECTED';
                    return (
                        <li key={id} className="flex flex-wrap items-center gap-4 px-5 py-5 sm:px-6">
                            <PlatformIcon platform={id} className="h-7 w-7" />
                            <div className="min-w-0 flex-1">
                                <p className="font-semibold text-gray-900">{platformLabel(id)}</p>
                                <p className="text-sm text-gray-500">{hint}</p>
                            </div>
                            {connection && <StatusPill tone={isActive ? 'success' : 'warning'}>{isActive ? 'Connecté' : 'À reconnecter'}</StatusPill>}
                            {isActive
                                ? <Button variant="ghost" onClick={() => setToDisconnect(id)}>Déconnecter</Button>
                                : (
                                    <Button variant="outline" onClick={() => void handleConnect(id)} loading={pending === id} loadingText="Connexion en cours…" disabled={!connections || Boolean(pending)}>
                                        {connection ? 'Reconnecter' : 'Connecter'}
                                    </Button>
                                )}
                        </li>
                    );
                })}
            </ul>
            {toDisconnect && (
                <ConfirmDialog
                    title={`Déconnecter ${platformLabel(toDisconnect)} ?`}
                    description="L’application ne publiera plus sur ce compte tant que vous ne l’aurez pas reconnecté."
                    confirmLabel="Déconnecter"
                    loading={pending === toDisconnect}
                    onConfirm={() => void handleDisconnect()}
                    onClose={() => setToDisconnect(null)}
                />
            )}
        </section>
    );
};

export default OAuthSection;
