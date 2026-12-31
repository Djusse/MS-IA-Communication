import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { cancelScheduled, moveScheduled } from '../../../api/schedule';
import { ToastContext } from '../../ui/toastContext';
import ScheduleDialog, { type ScheduledContent } from '../ScheduleDialog';

jest.mock('../../../api/schedule');
const onChanged = jest.fn();
const onClose = jest.fn();
const show = (values: Partial<ScheduledContent> = {}) => render(
    <MemoryRouter>
        <ToastContext.Provider value={jest.fn()}>
            <ScheduleDialog
                item={{ id: 'r1', kind: 'row', title: 'ERP', platform: 'TikTok', date: '2030-01-15T09:30:00', status: 'SCHEDULED', ...values }}
                onChanged={onChanged}
                onClose={onClose}
            />
        </ToastContext.Provider>
    </MemoryRouter>,
);

describe('ScheduleDialog', () => {
    beforeEach(() => jest.clearAllMocks());

    test('change la date sans décaler l’heure', async () => {
        show();
        const save = screen.getByRole('button', { name: 'Changer la date' });
        expect(save).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Heure'), { target: { value: '18:00' } });
        await userEvent.click(save);
        expect(moveScheduled).toHaveBeenCalledWith('row', 'r1', '2030-01-15T18:00');
        await waitFor(() => expect(onChanged).toHaveBeenCalled());
        expect(onClose).toHaveBeenCalled();
    });

    test('garde la fenêtre ouverte avec la raison quand l’envoi a déjà commencé', async () => {
        (cancelScheduled as jest.Mock).mockRejectedValueOnce(new Error('Ce contenu est déjà parti.'));
        show();
        await userEvent.click(screen.getByRole('button', { name: 'Annuler l’envoi' }));
        expect(await screen.findByText('Ce contenu est déjà parti.')).toBeInTheDocument();
        expect(onClose).not.toHaveBeenCalled();
    });

    test('un envoi annulé se reprogramme, un envoi parti ne change plus', () => {
        const { unmount } = show({ status: 'CANCELLED' });
        expect(screen.getByRole('button', { name: 'Reprogrammer' })).toBeEnabled();
        expect(screen.queryByRole('button', { name: 'Annuler l’envoi' })).not.toBeInTheDocument();
        unmount();
        show({ status: 'PUBLISHED' });
        expect(screen.queryByLabelText('Date')).not.toBeInTheDocument();
    });
});
