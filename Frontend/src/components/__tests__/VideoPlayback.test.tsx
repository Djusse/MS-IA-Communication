import { act, fireEvent, render, screen } from '@testing-library/react';
import VideoPlayback from '../VideoPlayback';

const answer = (status: number) => { globalThis.fetch = jest.fn().mockResolvedValue({ status }) as unknown as typeof fetch; };
const fail = async (container: HTMLElement) => {
    await act(async () => { fireEvent.error(container.querySelector('video')!); });
};

describe('VideoPlayback', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('une panne passagère relance la lecture sans annoncer de fichier perdu', async () => {
        answer(503);
        const { container } = render(<VideoPlayback src="/v.mp4" />);
        await fail(container);
        expect(screen.getByRole('status')).toHaveTextContent('Chargement de la vidéo');
        await act(async () => { jest.advanceTimersByTime(1000); });
        expect(container.querySelector('video')).toBeInTheDocument();
    });

    test('après plusieurs échecs, propose de réessayer', async () => {
        answer(503);
        const { container } = render(<VideoPlayback src="/v.mp4" />);
        for (let index = 0; index < 3; index += 1) {
            await fail(container);
            await act(async () => { jest.advanceTimersByTime(6000); });
        }
        await fail(container);
        expect(screen.getByRole('alert')).toHaveTextContent('Elle n’est pas perdue');
        fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
        expect(container.querySelector('video')).toBeInTheDocument();
    });

    test('un fichier vraiment absent est annoncé tout de suite', async () => {
        answer(404);
        const onMissing = jest.fn();
        const { container } = render(<VideoPlayback src="/v.mp4" onMissing={onMissing} />);
        await fail(container);
        expect(screen.getByRole('alert')).toHaveTextContent('n’existe plus');
        expect(onMissing).toHaveBeenCalledWith(true);
    });
});
