import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ImportIssue } from '../../../api/pipeline';
import ImportReview from '../ImportReview';
import { addAnswers, describeRows } from '../importAnswers';

const issue = (values: Partial<ImportIssue>): ImportIssue => ({
    column: 'type_contenu', kind: 'select', value: 'conseil', message: '« conseil » n’est pas une valeur connue.',
    options: ['educatif', 'formation'], suggestion: 'educatif', blocking: true, rows: [2, 4], label: null, ...values,
});
const time = issue({ column: 'heure_envoi', kind: 'time', value: '', options: [], suggestion: '09:00', blocking: false, rows: [3] });

describe('ImportReview', () => {
    test('une réponse vaut pour toutes les lignes, et s’ajoute aux précédentes', () => {
        expect(addAnswers({ 2: { nom_produit: 'ERP' } }, [issue({})], {})).toEqual({
            2: { nom_produit: 'ERP', type_contenu: 'educatif' }, 4: { type_contenu: 'educatif' },
        });
        expect(addAnswers({}, [issue({ suggestion: null })], {})).toEqual({});
    });

    test('envoie la suggestion ou le choix de l’utilisateur', async () => {
        const onApply = jest.fn();
        render(<ImportReview issues={[issue({}), time]} corrections={{}} validRows={1} busy={false} onApply={onApply} onSkip={jest.fn()} />);
        expect(screen.getByText(/Sans réponse, 2 lignes seront ignorées/)).toBeInTheDocument();
        await userEvent.selectOptions(screen.getByLabelText('Type de contenu'), 'formation');
        await userEvent.click(screen.getByRole('button', { name: /Appliquer mes choix/ }));
        expect(onApply).toHaveBeenCalledWith({
            2: { type_contenu: 'formation' }, 3: { heure_envoi: '09:00' }, 4: { type_contenu: 'formation' },
        });
    });

    test('laisse continuer sans répondre quand d’autres lignes sont prêtes', () => {
        const props = { corrections: {}, busy: false, onApply: jest.fn(), onSkip: jest.fn() };
        const { rerender } = render(<ImportReview {...props} issues={[issue({})]} validRows={0} />);
        expect(screen.queryByRole('button', { name: /Continuer/ })).not.toBeInTheDocument();
        rerender(<ImportReview {...props} issues={[time]} validRows={1} />);
        expect(screen.getByRole('button', { name: 'Garder minuit' })).toBeInTheDocument();
    });

    test('nomme les lignes', () => {
        expect([describeRows([5]), describeRows([2, 4]), describeRows([1, 2, 3, 4, 5, 6, 7, 8])]).toEqual([
            'Ligne 5', 'Lignes 2 et 4', 'Lignes 1, 2, 3, 4, 5, 6 et 2 autres',
        ]);
    });
});
