/**
 * API Video Settings - Préférences de qualité vidéo de l'utilisateur
 *
 * Ce module gère les préférences vidéo générales appliquées à toutes
 * les générations de l'utilisateur connecté :
 * 1. Lecture de la qualité courante
 * 2. Mise à jour de la qualité (appliquée à la prochaine génération)
 *
 * Les presets reprennent ceux du compositeur (Backend/app/services/video_composer.py),
 * qui ne descend jamais sous 720 px et 30 images par seconde. Seul « test » fait
 * exception : il donne un brouillon, dont la publication est toujours simulée.
 *
 * @author CamerFlowVideo Team
 */

import api from './axios';

// ========================================
// INTERFACES TYPESCRIPT
// ========================================

/**
 * Modes de qualité supportés par le backend.
 * Toute valeur en dehors de cette union sera rejetée par l'API.
 */
export type VideoQuality = 'test' | 'low' | 'medium' | 'high';
export type PublicationMode = 'SIMULATION' | 'REAL_ALLOWED';

/**
 * Préférences vidéo de l'utilisateur courant.
 */
export interface VideoSettingsData {
    quality: VideoQuality;
    publication_mode: PublicationMode;
}

/**
 * Preset de qualité présenté dans l'interface.
 */
export interface VideoQualityPreset {
    value: VideoQuality;
    label: string;
    aside: string;
    detail: string;
}

/** Choix présentés dans la page Paramètres. */
export const VIDEO_QUALITY_PRESETS: VideoQualityPreset[] = [
    {
        value: 'test',
        label: 'Test',
        aside: 'Simulation',
        detail: 'Un brouillon rapide et peu net, pour vérifier le contenu. Sa publication est toujours simulée.',
    },
    {
        value: 'low',
        label: 'Rapide',
        aside: '720p',
        detail: 'La plus rapide des qualités publiables sur tous les réseaux.',
    },
    {
        value: 'medium',
        label: 'Moyenne',
        aside: '810p',
        detail: 'Un peu plus nette, avec une fabrication plus longue.',
    },
    {
        value: 'high',
        label: 'Haute',
        aside: '1080p',
        detail: 'La meilleure netteté, conseillée pour vos publications. La fabrication est la plus longue.',
    },
];

// ========================================
// FONCTIONS API
// ========================================

export const getVideoSettings = async (): Promise<VideoSettingsData> => (
    (await api.get('/video-settings/')).data
);

/**
 * Met à jour la qualité vidéo de l'utilisateur connecté.
 * La nouvelle valeur sera utilisée dès la prochaine génération.
 * @param quality - Preset de qualité choisi
 * @returns Promise<VideoSettingsData> - Préférences mises à jour
 */
export const updateVideoSettings = async (
    quality: VideoQuality,
    publicationMode?: PublicationMode,
): Promise<VideoSettingsData> => {
    const res = await api.put('/video-settings/', {
        quality,
        ...(publicationMode ? { publication_mode: publicationMode } : {}),
    });
    return res.data;
};
