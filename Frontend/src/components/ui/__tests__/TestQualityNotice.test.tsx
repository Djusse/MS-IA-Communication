import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { getVideoSettings, updateVideoSettings, type VideoQuality } from '../../../api/videoSettings';
import { VideoSettings } from '../../settings/VideoSettings';
import { TestQualityNotice } from '../TestQualityNotice';
import { ToastContext } from '../toastContext';

jest.mock('../../../api/videoSettings', () => ({
    ...jest.requireActual('../../../api/videoSettings'),
    getVideoSettings: jest.fn(),
    updateVideoSettings: jest.fn(),
}));
const load = getVideoSettings as jest.MockedFunction<typeof getVideoSettings>;
const update = updateVideoSettings as jest.MockedFunction<typeof updateVideoSettings>;
const settings = (quality: VideoQuality) => ({ quality, publication_mode: 'REAL_ALLOWED' as const });

describe('Qualité Test', () => {
    test('prévient dès que l’on choisit Test, puis plus après un autre choix', async () => {
        const notify = jest.fn();
        load.mockResolvedValue(settings('low'));
        update.mockImplementation(async (quality) => settings(quality));
        render(<ToastContext.Provider value={notify}><VideoSettings show="quality" /></ToastContext.Provider>);

        expect(await screen.findByRole('radio', { name: /Rapide/ })).toBeChecked();
        expect(screen.queryByText('Vos publications seront simulées')).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole('radio', { name: /^Test/ }));
        expect(await screen.findByText('Vos publications seront simulées')).toBeInTheDocument();
        expect(notify).toHaveBeenCalledWith('Qualité Test enregistrée. Les publications seront simulées.');
        await userEvent.click(screen.getByRole('radio', { name: /Haute/ }));
        await waitFor(() => expect(screen.queryByText('Vos publications seront simulées')).not.toBeInTheDocument());
    });

    test.each([['test', true], ['low', false], ['high', false]] as const)('avant la fabrication, qualité %s', async (quality, shown) => {
        load.mockResolvedValue(settings(quality));
        render(<MemoryRouter><TestQualityNotice /></MemoryRouter>);
        await waitFor(() => expect(load).toHaveBeenCalled());
        if (shown) expect(await screen.findByRole('link', { name: 'Changer la qualité' })).toHaveAttribute('href', '/settings?tab=quality');
        else expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
});
