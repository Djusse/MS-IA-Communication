/** Retour d'une autorisation, dans la petite fenêtre ouverte par `openAuthPopup`. */
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { googleSheetsApi } from '../api/googleSheetsApi';
import { handleOAuthCallback } from '../api/social';
import Button from '../components/Button';
import { platformLabel } from '../components/ui/PlatformIcon';
import { sendAuthResult, takePendingOAuth, type AuthResult } from '../utils/authPopup';
import { errorMessage } from '../utils/errors';

const ZERNIO_ERRORS: Record<string, string> = {
    access_denied: 'Vous avez refusé l’autorisation.',
    account_mismatch: 'Vous vous êtes connecté avec un autre compte que celui attendu.',
    payment_required: 'Zernio demande de régulariser l’abonnement avant d’ajouter un compte.',
    free_tier_exceeded: 'Le forfait gratuit Zernio est plein. Libérez une place dans Zernio ou utilisez un compte déjà connecté.',
};

/** Zernio revient avec `connected=` en cas de succès, `error=` sinon, et jamais avec un code. */
const readZernioResult = (params: URLSearchParams): AuthResult | null => {
    const provider = params.get('connected') ?? params.get('platform') ?? '';
    const fromZernio = params.has('connectionId') || provider === 'tiktok' || provider === 'linkedin';
    if (params.has('code') || !fromZernio) return null;
    const error = params.get('error');
    if (error) {
        const detail = params.get('error_message') ?? params.get('error_description');
        return { ok: false, provider, message: ZERNIO_ERRORS[error] ?? detail ?? `Connexion refusée (${error}).` };
    }
    if (!params.has('connected')) {
        return { ok: false, provider, message: 'La connexion n’est pas terminée. Relancez-la et choisissez votre compte.' };
    }
    return { ok: true, provider, accountId: params.get('accountId') ?? undefined };
};

const completeOAuth = async (params: URLSearchParams): Promise<AuthResult> => {
    const pending = takePendingOAuth();
    const provider = pending?.provider ?? '';
    const refusal = params.get('error');
    if (refusal) {
        return { ok: false, provider, message: params.get('error_description') ?? ZERNIO_ERRORS[refusal] ?? `Connexion refusée (${refusal}).` };
    }
    const code = params.get('code');
    const state = params.get('state');
    if (!pending || !code || state !== pending.state) {
        return { ok: false, provider, message: 'Cette autorisation a expiré ou ne correspond pas à votre demande. Relancez la connexion.' };
    }
    try {
        const { success } = provider === 'google'
            ? await googleSheetsApi.handleAuthCallback(code, pending.state, pending.codeVerifier)
            : await handleOAuthCallback({ provider, code, state: pending.state, code_verifier: pending.codeVerifier });
        return success ? { ok: true, provider } : { ok: false, provider, message: 'Le serveur n’a pas pu enregistrer la connexion.' };
    } catch (error) {
        return { ok: false, provider, message: errorMessage(error, 'Le serveur n’a pas pu enregistrer la connexion.') };
    }
};

const AuthCallback = () => {
    const [result, setResult] = useState<AuthResult | null>(null);
    // Le code d'autorisation ne sert qu'une fois : un second passage échouerait.
    const started = useRef(false);

    useEffect(() => {
        if (started.current) return;
        started.current = true;
        const params = new URLSearchParams(window.location.search);
        void Promise.resolve(readZernioResult(params) ?? completeOAuth(params)).then((outcome) => {
            setResult(outcome);
            sendAuthResult(outcome);
            if (outcome.ok) window.setTimeout(() => window.close(), 1200);
        });
    }, []);

    return (
        <main className="flex min-h-screen items-center justify-center bg-gray-50 p-6">
            <div className="w-full max-w-sm text-center" role="status">
                {!result && (
                    <>
                        <Loader2 className="mx-auto h-10 w-10 animate-spin text-primary" aria-hidden="true" />
                        <h1 className="mt-5 text-xl font-bold text-gray-900">Connexion en cours</h1>
                    </>
                )}
                {result?.ok && (
                    <>
                        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden="true" />
                        <h1 className="mt-5 text-xl font-bold text-gray-900">{result.provider === 'google' ? 'Google' : platformLabel(result.provider)} est autorisé</h1>
                        <p className="mt-2 text-sm text-gray-500">Cette fenêtre se ferme toute seule. Sinon, revenez à l’application.</p>
                    </>
                )}
                {result && !result.ok && (
                    <>
                        <XCircle className="mx-auto h-10 w-10 text-red-600" aria-hidden="true" />
                        <h1 className="mt-5 text-xl font-bold text-gray-900">La connexion n’a pas abouti</h1>
                        <p className="mt-2 break-words text-sm text-gray-600">{result.message}</p>
                        <Button variant="outline" className="mt-6" onClick={() => window.close()}>Fermer</Button>
                    </>
                )}
            </div>
        </main>
    );
};

export default AuthCallback;
