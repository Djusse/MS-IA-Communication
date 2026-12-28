import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as zernio from '../../../api/zernio';
import type { ZernioNetwork, ZernioOverview } from '../../../api/zernio';
import ZernioSection from '../ZernioSection';

jest.mock('../../../api/zernio');
const mocked = zernio as jest.Mocked<typeof zernio>;

const network = (overrides: Partial<ZernioNetwork> = {}): ZernioNetwork => ({
    connection: null, ready: false, reason: null, available_accounts: [], ...overrides,
});

const overview = (overrides: Partial<ZernioOverview> = {}): ZernioOverview => ({
    configured: true,
    key_source: 'user',
    key_hint: '1234',
    server_key_available: false,
    profiles: [],
    profile_id: null,
    error: null,
    networks: { tiktok: network(), linkedin: network() },
    ...overrides,
});

describe('ZernioSection', () => {
    beforeEach(() => jest.clearAllMocks());

    test('sans clé, guide vers sa création puis propose les réseaux une fois la clé vérifiée', async () => {
        mocked.getZernioOverview.mockResolvedValue(overview({ configured: false, key_source: null, key_hint: null }));
        mocked.saveZernioKey.mockResolvedValue(overview());
        render(<ZernioSection />);

        expect(await screen.findByRole('link', { name: /Ouvrir Zernio/ })).toHaveAttribute('href', 'https://zernio.com/dashboard/api-keys');
        expect(screen.queryByRole('button', { name: 'Connecter TikTok' })).not.toBeInTheDocument();

        await userEvent.type(screen.getByLabelText('Clé API Zernio'), 'sk_cle_de_test');
        await userEvent.click(screen.getByRole('button', { name: 'Vérifier et enregistrer' }));

        expect(await screen.findByRole('button', { name: 'Connecter TikTok' })).toBeEnabled();
        expect(mocked.saveZernioKey).toHaveBeenCalledWith('sk_cle_de_test');
    });

    test('une clé refusée laisse la saisie en place avec la raison', async () => {
        mocked.getZernioOverview.mockResolvedValue(overview({ configured: false, key_source: null, key_hint: null }));
        mocked.saveZernioKey.mockRejectedValue(new Error('Zernio refuse cette clé API.'));
        render(<ZernioSection />);

        await userEvent.type(await screen.findByLabelText('Clé API Zernio'), 'sk_mauvaise');
        await userEvent.click(screen.getByRole('button', { name: 'Vérifier et enregistrer' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Zernio refuse cette clé API.');
        expect(screen.getByLabelText('Clé API Zernio')).toHaveValue('sk_mauvaise');
    });

    test('un compte déjà autorisé dans Zernio s’utilise sans nouvelle autorisation', async () => {
        const account = { id: 'acc', name: 'Megasoft', username: 'megasoft', picture: null, usable: true };
        mocked.getZernioOverview.mockResolvedValue(overview({
            networks: { tiktok: network({ available_accounts: [account] }), linkedin: network() },
        }));
        const connected = overview({
            networks: {
                tiktok: network({ connection: { account_id: 'acc', name: 'Megasoft', detail: '@megasoft' }, ready: true }),
                linkedin: network(),
            },
        });
        mocked.attachZernioAccount.mockResolvedValue({ status: 'connected', overview: connected });
        render(<ZernioSection />);

        await userEvent.click(await screen.findByRole('button', { name: 'Utiliser Megasoft' }));

        expect(await screen.findByText('Prêt à publier')).toBeInTheDocument();
        await waitFor(() => expect(mocked.getZernioConnectUrl).not.toHaveBeenCalled());
    });
});
