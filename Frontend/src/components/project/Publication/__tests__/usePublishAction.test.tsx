import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import { act, renderHook } from '@testing-library/react';

import { publishVideo } from '../../../../api/social';
import type { PublishVideoRequest, PublishVideoResponse } from '../../../../types/social';
import { usePublishAction } from '../hooks/usePublishAction';

jest.mock('../../../../api/social');

const mockedPublishVideo = jest.mocked(publishVideo);

const request: PublishVideoRequest = {
    video_version_id: 'video-42',
    platforms: ['tiktok'],
    title: 'Titre TikTok',
    description: 'Légende TikTok',
    publication_mode: 'REAL',
    real_publication_confirmed: true,
    privacy_level: 'public',
    schedule_mode: 'NOW',
};

const response: PublishVideoResponse = {
    success: true,
    publication_mode: 'REAL',
    posts: [
        {
            id: 'local-post-1',
            platform: 'tiktok_zernio',
            status: 'processing',
            provider_post_id: 'zernio-post-1',
        },
    ],
    message: 'Publication lancée',
};

const flush = async (): Promise<void> => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

describe('usePublishAction', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('ignore un second appel tant que le premier n’est pas terminé', async () => {
        let resolveRequest: (value: PublishVideoResponse) => void = () => undefined;
        const pendingResponse = new Promise<PublishVideoResponse>((resolve) => {
            resolveRequest = resolve;
        });
        mockedPublishVideo.mockReturnValueOnce(pendingResponse);

        const { result } = renderHook(() => usePublishAction());
        let firstCall: Promise<PublishVideoResponse | null>;
        let secondCall: Promise<PublishVideoResponse | null>;

        act(() => {
            firstCall = result.current.publish(request);
            secondCall = result.current.publish(request);
        });

        expect(mockedPublishVideo).toHaveBeenCalledTimes(1);
        expect(await secondCall!).toBeNull();

        resolveRequest(response);
        await flush();
        expect(await firstCall!).toEqual(response);
        expect(result.current.isPublishing).toBe(false);
    });
});
