import api from './axios';

export interface PromptTemplate {
    id: string;
    name: string;
    category: string;
    content_type: string;
    platform: string;
    publication_type: string;
    body: string;
    default_body: string;
    updated_at: string | null;
}

export const getPromptTemplates = async (): Promise<PromptTemplate[]> => (await api.get('/prompt-templates/')).data;

export const savePromptTemplate = async (id: string, body: string): Promise<PromptTemplate> =>
    (await api.patch(`/prompt-templates/${id}`, { body })).data;

export const resetPromptTemplate = async (id: string): Promise<PromptTemplate> =>
    (await api.post(`/prompt-templates/${id}/reset`)).data;
