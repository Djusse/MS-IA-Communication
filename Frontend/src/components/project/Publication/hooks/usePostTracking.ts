/**
 * Suit les publications acceptées mais pas encore confirmées par le réseau.
 * Le suivi s'arrête à la réponse définitive, ou au bout de dix minutes.
 */
import { useEffect, useMemo, useState } from 'react';
import { getPostsStatus } from '../../../../api/social';
import type { PostStatusResponse, PublishVideoResponse } from '../../../../types/social';
import { isInFlight } from '../utils/postStatus';

const INTERVAL_MS = 8_000;
const MAX_CHECKS = 75;

export const usePostTracking = (result: PublishVideoResponse | null, videoVersionId: string | null, onSettled: () => void) => {
    const [live, setLive] = useState<PostStatusResponse[]>([]);
    const [timedOut, setTimedOut] = useState(false);

    useEffect(() => {
        if (!result || !videoVersionId || !result.posts.some(({ status }) => isInFlight(status))) return undefined;
        const ids = new Set(result.posts.map(({ id }) => id));
        let checks = 0;
        const check = async () => {
            checks += 1;
            if (checks > MAX_CHECKS) {
                window.clearInterval(timer);
                setTimedOut(true);
                return;
            }
            try {
                const posts = (await getPostsStatus(videoVersionId)).filter(({ post_id: id }) => ids.has(id));
                setLive(posts);
                if (posts.length && !posts.some(({ status }) => isInFlight(status))) {
                    window.clearInterval(timer);
                    onSettled();
                }
            } catch {
                // Une lecture manquée est rattrapée par la suivante.
            }
        };
        const timer = window.setInterval(() => void check(), INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [result, videoVersionId, onSettled]);

    const posts = useMemo(() => result?.posts.map((post) => {
        const update = live.find(({ post_id: id }) => id === post.id);
        return update
            ? { ...post, status: update.status, post_url: update.post_url ?? post.post_url, error: update.error ?? post.error, published_at: update.published_at ?? post.published_at }
            : post;
    }) ?? [], [result, live]);

    return { posts, timedOut };
};
