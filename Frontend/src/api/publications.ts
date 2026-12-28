/** Historique des envois d'un projet vers les réseaux. */
import api from './axios';
import type { PostMetrics } from './videos';

export interface ProjectPost {
    id: string;
    platform: string;
    status: string;
    post_url: string | null;
    title: string | null;
    description: string | null;
    error: string | null;
    scheduled_at: string | null;
    published_at: string | null;
    created_at: string | null;
    metrics?: PostMetrics | null;
}

export const getProjectPosts = async (projectId: string): Promise<ProjectPost[]> => (
    (await api.get<ProjectPost[]>(`/publications/project/${projectId}`)).data
);
