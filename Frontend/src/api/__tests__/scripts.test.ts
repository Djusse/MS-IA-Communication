import api from '../axios';
import { getExistingScriptVersion, getScriptHistory } from '../scripts';

jest.mock('../axios', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
  },
}));

const mockedApi = api as jest.Mocked<typeof api>;

describe('Scripts API', () => {
  beforeEach(() => jest.clearAllMocks());

  it('récupère l’historique filtré par projet', async () => {
    const history = [
      {
        id: 'script-v2',
        project_id: 'project-1',
        project_name: 'Projet test',
        project_type: 'Projet Vidéo',
        version: 2,
        status: 'review' as const,
        updated_at: '2026-09-16T12:00:00Z',
        author_name: 'Test',
      },
    ];
    mockedApi.get.mockResolvedValueOnce({ data: history });

    await expect(getScriptHistory('project-1')).resolves.toEqual(history);
    expect(mockedApi.get).toHaveBeenCalledWith('/script-versions/history', {
      params: { project_id: 'project-1' },
    });
  });

  it('retourne la version existante la plus récente sans en créer une autre', async () => {
    mockedApi.get.mockResolvedValueOnce({
      data: [
        {
          id: 'script-v3',
          project_id: 'project-1',
          project_name: 'Projet test',
          project_type: 'Projet Vidéo',
          version: 3,
          status: 'validated',
          updated_at: '2026-09-16T13:00:00Z',
          author_name: 'Test',
        },
        {
          id: 'script-v2',
          project_id: 'project-1',
          project_name: 'Projet test',
          project_type: 'Projet Vidéo',
          version: 2,
          status: 'review',
          updated_at: '2026-09-16T12:00:00Z',
          author_name: 'Test',
        },
      ],
    });

    await expect(getExistingScriptVersion('project-1')).resolves.toMatchObject({
      id: 'script-v3',
      version: 3,
    });
    expect(mockedApi.get).toHaveBeenCalledTimes(1);
  });

  it('retourne null lorsque le projet ne possède aucune version', async () => {
    mockedApi.get.mockResolvedValueOnce({ data: [] });

    await expect(getExistingScriptVersion('project-1')).resolves.toBeNull();
  });
});
