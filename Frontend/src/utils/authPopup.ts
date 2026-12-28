/**
 * Fenêtre d'autorisation (Zernio, Google, YouTube, Facebook…).
 *
 * La fenêtre est ouverte dès le clic, avant l'appel au serveur : ouverte après,
 * les navigateurs la bloquent. Le résultat revient par un canal du navigateur
 * plutôt que par `window.opener`, que certains réseaux coupent en chemin.
 */
const CHANNEL = 'ms-ia-auth';
const PENDING_KEY = 'oauth_pending';

export interface AuthResult {
    ok: boolean;
    provider: string;
    message?: string;
    /** Compte que Zernio vient de relier. */
    accountId?: string;
}

export interface PendingOAuth {
    provider: string;
    state: string;
    codeVerifier: string;
}

export const savePendingOAuth = (pending: PendingOAuth): void =>
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));

/** Lit puis efface l'autorisation en attente : un code ne sert qu'une fois. */
export const takePendingOAuth = (): PendingOAuth | null => {
    const stored = localStorage.getItem(PENDING_KEY);
    localStorage.removeItem(PENDING_KEY);
    return stored ? JSON.parse(stored) as PendingOAuth : null;
};

export const sendAuthResult = (result: AuthResult): void => {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage(result);
    channel.close();
};

/** Renvoie le résultat, ou `null` si la fenêtre a été fermée avant la fin. */
export const openAuthPopup = async (getUrl: () => Promise<string>): Promise<AuthResult | null> => {
    const left = window.screenX + Math.max(0, (window.outerWidth - 560) / 2);
    const popup = window.open('', 'ms-ia-auth', `popup,width=560,height=720,left=${left},top=${window.screenY + 60}`);
    if (!popup) {
        throw new Error('Le navigateur a bloqué la fenêtre de connexion. Autorisez les fenêtres pour ce site, puis réessayez.');
    }
    popup.document.title = 'Connexion';
    popup.document.body.textContent = 'Ouverture de la page de connexion…';

    const channel = new BroadcastChannel(CHANNEL);
    try {
        const result = new Promise<AuthResult>((resolve) => {
            channel.onmessage = ({ data }: MessageEvent<AuthResult>) => resolve(data);
        });
        popup.location.href = await getUrl();
        let timer: number | undefined;
        const closed = new Promise<null>((resolve) => {
            timer = window.setInterval(() => {
                // Une fenêtre coupée de la nôtre par le réseau social se déclare « fermée »
                // alors qu'elle est encore devant : on attend donc le retour sur cette page.
                if (popup.closed && document.hasFocus()) resolve(null);
            }, 1000);
        });
        return await Promise.race([result, closed]).finally(() => window.clearInterval(timer));
    } catch (error) {
        popup.close();
        throw error;
    } finally {
        channel.close();
    }
};
