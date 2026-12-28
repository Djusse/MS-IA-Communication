/**
 * Hook `usePublishAction` - Déclenchement d'une publication.
 *
 * Isole l'appel réseau et son état (chargement, résultat, erreur) du reste de
 * l'orchestrateur. La construction de la requête (plateformes, planification,
 * titre, description) reste à la charge de l'appelant afin de garder ce hook
 * générique et réutilisable.
 */

import { useCallback, useRef, useState } from 'react';
import { publishVideo } from '../../../../api/social';
import type { PublishVideoRequest, PublishVideoResponse } from '../../../../types/social';

export interface UsePublishActionResult {
    /** Vrai pendant l'appel de publication. */
    isPublishing: boolean;
    /** Résultat renvoyé par le backend, si la publication a abouti. */
    result: PublishVideoResponse | null;
    /** Message d'erreur lisible, le cas échéant. */
    error: string | null;
    /** Lance la publication et retourne le résultat (ou null en cas d'échec). */
    publish: (request: PublishVideoRequest) => Promise<PublishVideoResponse | null>;
    /** Réinitialise le résultat et l'erreur (nouvel essai). */
    reset: () => void;
}

const getPublishErrorMessage = (error: unknown): string => {
    if (typeof error === 'object' && error !== null) {
        const response = (error as {
            response?: {
                data?: {
                    detail?: unknown;
                    message?: unknown;
                };
            };
        }).response;
        const detail = response?.data?.detail ?? response?.data?.message;

        if (typeof detail === 'string' && detail.trim()) {
            return detail;
        }
        if (Array.isArray(detail)) {
            const messages = detail
                .map((item) => {
                    if (typeof item === 'string') return item;
                    if (typeof item === 'object' && item !== null && 'msg' in item) {
                        return String((item as { msg?: unknown }).msg ?? '');
                    }
                    return '';
                })
                .filter(Boolean);
            if (messages.length > 0) return messages.join('; ');
        }
    }

    return error instanceof Error
        ? error.message
        : 'Échec lors du lancement de la publication.';
};

export const usePublishAction = (): UsePublishActionResult => {
    const [isPublishing, setIsPublishing] = useState(false);
    const [result, setResult] = useState<PublishVideoResponse | null>(null);
    const [error, setError] = useState<string | null>(null);
    // Un état React ne suffit pas à bloquer deux clics dans le même cycle.
    const publishingRef = useRef(false);

    const publish = useCallback(
        async (request: PublishVideoRequest): Promise<PublishVideoResponse | null> => {
            if (publishingRef.current) return null;
            publishingRef.current = true;
            setIsPublishing(true);
            setError(null);
            try {
                const response = await publishVideo(request);
                setResult(response);
                return response;
            } catch (err) {
                setError(getPublishErrorMessage(err));
                return null;
            } finally {
                publishingRef.current = false;
                setIsPublishing(false);
            }
        },
        [],
    );

    const reset = useCallback(() => {
        setResult(null);
        setError(null);
    }, []);

    return { isPublishing, result, error, publish, reset };
};
