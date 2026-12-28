import { isAxiosError } from 'axios';

/** Message lisible à partir d'une erreur d'API ; `fallback` si le serveur n'en donne pas. */
export const errorMessage = (error: unknown, fallback: string): string => {
    if (isAxiosError(error)) {
        if (!error.response) return 'Le serveur ne répond pas. Vérifiez votre connexion puis réessayez.';
        const detail: unknown = error.response.data?.detail;
        if (typeof detail === 'string' && detail) return detail;
        if (Array.isArray(detail)) {
            const messages = detail
                .map((item: { msg?: string }) => item?.msg?.replace(/^Value error, /, ''))
                .filter(Boolean);
            if (messages.length) return messages.join(' ');
        }
        return fallback;
    }
    return error instanceof Error && error.message ? error.message : fallback;
};
