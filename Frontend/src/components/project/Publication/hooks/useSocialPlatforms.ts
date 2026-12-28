/**
 * Réseaux sur lesquels on peut publier : TikTok et LinkedIn par Zernio,
 * YouTube et Facebook par connexion directe. Un réseau non connecté ne peut
 * pas être sélectionné.
 */
import { useCallback, useEffect, useState } from 'react';
import { getSocialConnections, getYouTubeChannelInfo } from '../../../../api/social';
import { getZernioReadiness, type ZernioReadiness } from '../../../../api/zernio';
import { errorMessage } from '../../../../utils/errors';

export interface SocialPlatform {
    id: string;
    connected: boolean;
    /** Compte sur lequel la publication partira. */
    accountName: string | null;
    /** Raison pour laquelle un compte relié ne peut pas encore publier. */
    reason: string | null;
    enabled: boolean;
}

const CATALOG = ['tiktok', 'linkedin', 'youtube', 'facebook'];

const readChannelTitle = async (): Promise<string | null> => {
    try {
        return (await getYouTubeChannelInfo()).channel_info?.title ?? null;
    } catch {
        // Le nom de la chaîne est un confort : son absence n'empêche pas de publier.
        return null;
    }
};

export const useSocialPlatforms = (preferred: string | null) => {
    const [platforms, setPlatforms] = useState<SocialPlatform[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            try {
                const [connections, zernio] = await Promise.all([
                    getSocialConnections(),
                    getZernioReadiness().catch(() => null),
                ]);
                const isLinked = (id: string) => connections.some(({ provider, connection_status: status }) => (
                    provider === id && status === 'CONNECTED'
                ));
                const channel = isLinked('youtube') ? await readChannelTitle() : null;
                if (cancelled) return;
                setPlatforms(CATALOG.map((id) => {
                    if (id === 'tiktok' || id === 'linkedin') {
                        const network: ZernioReadiness | undefined = zernio?.networks[id];
                        return {
                            id,
                            connected: Boolean(network?.ready),
                            accountName: network?.connection?.name ?? null,
                            reason: network?.reason ?? null,
                            enabled: false,
                        };
                    }
                    return { id, connected: isLinked(id), accountName: id === 'youtube' ? channel : null, reason: null, enabled: false };
                }));
            } catch (failure) {
                if (!cancelled) setError(errorMessage(failure, 'Vos comptes connectés n’ont pas pu être vérifiés.'));
            }
        };
        void load();
        return () => { cancelled = true; };
    }, []);

    // Seul le réseau du projet est coché d'avance : la vidéo est faite à son format.
    const [selection, setSelection] = useState<Record<string, boolean>>({});
    const togglePlatform = useCallback((id: string, enabled: boolean) => {
        setSelection((previous) => ({ ...previous, [id]: enabled }));
    }, []);

    return {
        platforms: platforms?.map((platform) => ({
            ...platform,
            enabled: platform.connected && (selection[platform.id] ?? platform.id === preferred),
        })) ?? null,
        error,
        togglePlatform,
    };
};
