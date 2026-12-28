import { renderHook, waitFor } from '@testing-library/react';
import { canNavigateTo, useProjectState } from '../useProjectState';

jest.mock('../../api/projects', () => ({
    getProject: jest.fn(),
}));
jest.mock('../../api/scripts', () => ({
    getScript: jest.fn(),
}));

import { getProject } from '../../api/projects';
import { getScript } from '../../api/scripts';

const mockGetProject = getProject as jest.MockedFunction<typeof getProject>;
const mockGetScript = getScript as jest.MockedFunction<typeof getScript>;

const baseProject = {
    id: 'p1',
    name: 'linkedin_vid_1',
    status: 'SCRIPT_VALIDATED',
    platforms: ['LINKEDIN'],
    publication_type: 'video',
    source_documents: [{ id: 'doc1' }],
};

const renderProjectState = async () => {
    const { result } = renderHook(() => useProjectState('p1'));
    await waitFor(() => expect(result.current.state.isLoading).toBe(false));
    return result;
};

beforeEach(() => {
    jest.clearAllMocks();
    mockGetScript.mockResolvedValue([{ index: 1, title: 'Accroche' }] as any);
});

describe('useProjectState — détection de la validation du script', () => {
    it('reconnaît une version validée même si ce n’est pas la dernière du tableau', async () => {
        // L'éditeur crée une nouvelle version non validée dès qu'on modifie un
        // script déjà validé : le dernier élément n'est donc pas représentatif.
        mockGetProject.mockResolvedValue({
            ...baseProject,
            script_versions: [
                { id: 'v1', version: 1, is_validated: true },
                { id: 'v2', version: 2, is_validated: false },
            ],
        } as any);

        const result = await renderProjectState();

        expect(result.current.state.scriptValidated).toBe(true);
        expect(result.current.state.scriptVersionId).toBe('v1');
        expect(canNavigateTo('video', result.current.state)).toBe(true);
    });

    it('reste bloqué tant qu’aucune version n’est validée', async () => {
        mockGetProject.mockResolvedValue({
            ...baseProject,
            status: 'DRAFT',
            script_versions: [
                { id: 'v1', version: 1, is_validated: false },
                { id: 'v2', version: 2, is_validated: false },
            ],
        } as any);

        const result = await renderProjectState();

        expect(result.current.state.scriptValidated).toBe(false);
        // À défaut de version validée, on expose la version la plus récente.
        expect(result.current.state.scriptVersionId).toBe('v2');
        expect(canNavigateTo('video', result.current.state)).toBe(false);
    });

    it('accepte l’ancien champ validated des réponses historiques', async () => {
        mockGetProject.mockResolvedValue({
            ...baseProject,
            script_versions: [{ id: 'v1', version: 1, validated: true }],
        } as any);

        const result = await renderProjectState();

        expect(result.current.state.scriptValidated).toBe(true);
    });

    it('n’ouvre pas l’étape vidéo pour un projet de message LinkedIn', async () => {
        mockGetProject.mockResolvedValue({
            ...baseProject,
            publication_type: 'message_linkedin',
            script_versions: [{ id: 'v1', version: 1, is_validated: true }],
        } as any);

        const result = await renderProjectState();

        expect(result.current.state.publicationType).toBe('message_linkedin');
        expect(canNavigateTo('video', result.current.state)).toBe(false);
        expect(canNavigateTo('publication', result.current.state)).toBe(true);
    });
});
