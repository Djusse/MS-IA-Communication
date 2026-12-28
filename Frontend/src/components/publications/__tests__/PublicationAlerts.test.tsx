import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { getPublicationAlerts, type PublicationAlert } from '../../../api/alerts';
import PublicationAlertsProvider from '../../../context/PublicationAlertsProvider';
import { ToastContext } from '../../ui/toastContext';
import PostResults from '../PostResults';
import PublicationAlerts from '../PublicationAlerts';

jest.mock('../../../api/alerts');
const load = getPublicationAlerts as jest.MockedFunction<typeof getPublicationAlerts>;

const alert = (id: string, title: string): PublicationAlert => ({
    id, title, kind: 'failed', platform: 'tiktok', message: 'TikTok a refusé la vidéo', link: '/projects/p1/publications', since: '2026-12-28T10:00:00',
});
const notify = jest.fn();
const show = () => render(
    <MemoryRouter>
        <ToastContext.Provider value={notify}>
            <PublicationAlertsProvider><PublicationAlerts /></PublicationAlertsProvider>
        </ToastContext.Provider>
    </MemoryRouter>,
);

describe('PublicationAlerts', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        let stored: string | null = null;
        (localStorage.getItem as jest.Mock).mockImplementation(() => stored);
        (localStorage.setItem as jest.Mock).mockImplementation((_key: string, value: string) => { stored = value; });
    });
    afterEach(() => jest.useRealTimers());

    test('donne la raison et le lien, et une alerte masquée le reste au retour sur la page', async () => {
        load.mockResolvedValue([alert('a', 'Vidéo A'), alert('b', 'Vidéo B')]);
        const { unmount } = show();
        expect(await screen.findByText('2 publications demandent votre attention')).toBeInTheDocument();
        expect(screen.getAllByRole('link', { name: /Voir la publication/ })[0]).toHaveAttribute('href', '/projects/p1/publications');
        await userEvent.click(screen.getByRole('button', { name: /Masquer l’alerte Vidéo A/ }));
        expect(screen.queryByText('Vidéo A')).not.toBeInTheDocument();
        unmount();
        show();
        expect(await screen.findByText('Vidéo B')).toBeInTheDocument();
        expect(screen.queryByText('Vidéo A')).not.toBeInTheDocument();
    });

    test('prévient d’un nouvel échec, sans répéter ceux déjà affichés à l’arrivée', async () => {
        jest.useFakeTimers();
        load.mockResolvedValueOnce([alert('a', 'Vidéo A')]).mockResolvedValue([alert('a', 'Vidéo A'), alert('b', 'Vidéo B')]);
        show();
        await act(async () => { await jest.advanceTimersByTimeAsync(0); });
        expect(notify).not.toHaveBeenCalled();
        await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
        await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
        expect(notify).toHaveBeenCalledTimes(1);
        expect(notify).toHaveBeenCalledWith('Vidéo B : échec sur TikTok.', 'error');
    });
});

describe('PostResults', () => {
    const empty = { views: null, impressions: null, likes: null, comments: null, shares: null, note: null, synced_at: null };

    test('affiche un vrai zéro mais pas un chiffre que le réseau ne donne pas', () => {
        render(<PostResults metrics={{ ...empty, views: 12500, likes: 0 }} />);
        expect(screen.getByTitle(/12.500 vues/)).toBeInTheDocument();
        expect(screen.getByTitle('0 mentions J’aime')).toBeInTheDocument();
        expect(screen.queryByText('partages')).not.toBeInTheDocument();
    });

    test('sans aucun chiffre, n’affiche rien', () => {
        const { container } = render(<PostResults metrics={empty} />);
        expect(container).toBeEmptyDOMElement();
    });
});
