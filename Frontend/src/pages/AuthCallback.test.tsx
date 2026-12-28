import { render, screen, waitFor } from '@testing-library/react';
import { sendAuthResult } from '../utils/authPopup';
import AuthCallback from './AuthCallback';

jest.mock('../utils/authPopup');
jest.mock('../api/social');
jest.mock('../api/googleSheetsApi');

const open = (query: string) => {
    window.history.replaceState({}, '', `/auth/callback?${query}`);
    render(<AuthCallback />);
};

describe('Retour de Zernio', () => {
    beforeEach(() => jest.clearAllMocks());

    test('compte relié', async () => {
        open('connectionId=c1&connection_status=connected&connected=linkedin&accountId=acc1&username=delta');
        await waitFor(() => expect(sendAuthResult).toHaveBeenCalledWith({ ok: true, provider: 'linkedin', accountId: 'acc1' }));
    });

    test('un refus est reconnu même si Zernio ne redit pas de quel réseau il s’agit', async () => {
        open('connectionId=c1&error=access_denied&error_message=denied');
        expect(await screen.findByText(/Vous avez refusé l’autorisation/)).toBeInTheDocument();
    });

    test('un choix resté en suspens n’est pas pris pour une réussite', async () => {
        open('connectionId=c1&connection_status=awaiting_selection&platform=linkedin');
        await waitFor(() => expect(sendAuthResult).toHaveBeenCalledWith(expect.objectContaining({ ok: false })));
    });
});
