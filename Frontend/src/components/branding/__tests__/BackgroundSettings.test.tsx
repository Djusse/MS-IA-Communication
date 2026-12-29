import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BackgroundSettings from '../BackgroundSettings';

jest.mock('../BackgroundThumbnail', () => ({ __esModule: true, default: () => null }));
jest.mock('../ImageUpload', () => ({ __esModule: true, default: () => null }));

const props = {
    backgrounds: [{ id: 'a', url: '', name: 'Sombre', is_system: true }, { id: 'b', url: '', name: 'Clair', is_system: true }],
    selections: { portrait: 'a', square: 'b', landscape: null },
    color: '#000000',
    busy: false,
    onFormatChange: jest.fn(), onUpload: jest.fn(), onSelect: jest.fn(), onSelectAll: jest.fn(), onDelete: jest.fn(),
};

test('la galerie montre et change le fond du format choisi', async () => {
    const { rerender } = render(<BackgroundSettings {...props} format="portrait" />);
    expect(screen.getByRole('button', { name: 'Sombre' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Clair' }));
    expect(props.onSelect).toHaveBeenCalledWith('b');

    await userEvent.click(screen.getByRole('button', { name: /Paysage/ }));
    expect(props.onFormatChange).toHaveBeenCalledWith('landscape');
    rerender(<BackgroundSettings {...props} format="landscape" />);
    expect(screen.getByRole('button', { name: 'Couleur unie' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Utiliser pour les trois formats' }));
    expect(props.onSelectAll).toHaveBeenCalledWith(null);
});
