import api from './axios';
import { VideoFormat } from '../types/enums';

interface GenerationParamsPayload {
    category?: string;
    format?: string;
}

export const upsertGenerationParams = async (
    projectId: string,
    payload: GenerationParamsPayload,
) => {
    const existing = await api.get(`/generation-params/project/${projectId}`).catch((error) => {
        if (error.response?.status === 404) return { data: null };
        throw error;
    });
    if (existing.data?.id) {
        const response = await api.put(`/generation-params/${existing.data.id}`, payload);
        return response.data;
    }
    const response = await api.post('/generation-params/', {
        project_id: projectId,
        format: payload.format || VideoFormat.LANDSCAPE_HD,
        category: payload.category,
    });
    return response.data;
};
