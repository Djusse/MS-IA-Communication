/** Connexion des comptes TikTok et LinkedIn à travers Zernio. */
import api from './axios';

export type ZernioPlatform = 'tiktok' | 'linkedin';

export interface ZernioConnection {
    account_id: string | null;
    name: string | null;
    detail: string | null;
    organization_urn?: string | null;
}

export interface ZernioReadiness {
    connection: ZernioConnection | null;
    /** Vrai si une publication réelle peut partir maintenant. */
    ready: boolean;
    /** Ce qui bloque, le cas échéant. */
    reason: string | null;
}

export interface ZernioAccount {
    id: string;
    name: string;
    username: string | null;
    picture: string | null;
    usable: boolean;
}

export interface ZernioNetwork extends ZernioReadiness {
    /** Comptes déjà reliés dans Zernio, utilisables sans nouvelle autorisation. */
    available_accounts: ZernioAccount[];
}

export interface ZernioProfile {
    id: string;
    name: string;
    is_default: boolean;
    account_count: number;
}

export interface ZernioOverview {
    configured: boolean;
    /** Clé enregistrée par l'utilisateur, ou fournie par le serveur. */
    key_source: 'user' | 'server' | null;
    key_hint: string | null;
    server_key_available: boolean;
    profiles: ZernioProfile[];
    profile_id: string | null;
    error: string | null;
    networks: Record<ZernioPlatform, ZernioNetwork>;
}

export interface ZernioPage {
    urn: string;
    name: string;
}

export type AttachResult =
    | { status: 'connected'; overview: ZernioOverview }
    | { status: 'choose_account'; overview: ZernioOverview }
    | { status: 'choose_page'; account_id: string; pages: ZernioPage[] };

const BASE = '/social/zernio';

export const getZernioOverview = async (): Promise<ZernioOverview> => (await api.get(`${BASE}/overview`)).data;

export const getZernioReadiness = async (): Promise<{
    configured: boolean;
    networks: Record<ZernioPlatform, ZernioReadiness>;
}> => (await api.get(`${BASE}/readiness`)).data;

export const saveZernioKey = async (apiKey: string): Promise<ZernioOverview> =>
    (await api.put(`${BASE}/key`, { api_key: apiKey })).data;

export const deleteZernioKey = async (): Promise<ZernioOverview> => (await api.delete(`${BASE}/key`)).data;

export const selectZernioProfile = async (profileId: string): Promise<ZernioOverview> =>
    (await api.put(`${BASE}/profile`, { profile_id: profileId })).data;

/** Adresse d'autorisation à ouvrir ; Zernio ramène ensuite sur /auth/callback. */
export const getZernioConnectUrl = async (platform: ZernioPlatform): Promise<string> => (
    await api.get<{ auth_url: string }>(`${BASE}/${platform}/connect`, {
        params: { redirect_url: `${window.location.origin}/auth/callback` },
    })
).data.auth_url;

export const attachZernioAccount = async (
    platform: ZernioPlatform,
    choice: { account_id?: string; organization_urn?: string } = {},
): Promise<AttachResult> => (await api.post(`${BASE}/${platform}/attach`, choice)).data;

export const refreshZernioNetwork = async (platform: ZernioPlatform): Promise<ZernioOverview> =>
    (await api.post(`${BASE}/${platform}/refresh`)).data;

export const detachZernioNetwork = async (platform: ZernioPlatform): Promise<ZernioOverview> =>
    (await api.delete(`${BASE}/${platform}`)).data;

/** Vérifie une publication auprès de Zernio sans rien publier. */
export const testZernioNetwork = async (
    platform: ZernioPlatform,
    payload: { content: string; video_version_id?: string },
): Promise<void> => {
    await api.post(`${BASE}/${platform}/test`, payload);
};
