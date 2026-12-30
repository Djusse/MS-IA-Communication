/**
 * API Pipeline V2 - Gestion du pipeline de génération vidéo
 * 
 * Ce fichier gère les opérations du pipeline V2 :
 * 1. Lancement de batchs depuis Excel
 * 2. Suivi du statut des lignes en temps réel (SSE)
 * 3. Récupération des logs structurés
 * 4. Génération d'URLs de streaming vidéo
 * 
 * Fonctionnalités principales :
 * - Polling ou SSE pour le suivi de statut
 * - Gestion des erreurs et reconnexion automatique
 * - Logs structurés pour débogage
 * - URLs présignées pour streaming vidéo
 * 
 * @author CamerFlowVideo Team
 * @version 2.0.0
 */

import api from './axios';

// ========================================
// INTERFACES TYPESCRIPT PIPELINE
// ========================================

/**
 * Interface représentant le statut d'une ligne de pipeline
 */
export interface PipelineRowStatus {
  row_id: string;
  id_video: string | null;
  project_id: string | null;
  plateforme_cible: string;
  type_publication: string;
  status: string;
  current_step: string | null;
  error_message: string | null;
  video_url: string | null;
  published_url: string | null;
  date_publication: string | null;
  message_linkedin: string | null;
  /** Publication prévue, mais aucun compte n'est relié à ce réseau. */
  account_missing?: boolean;
}

/**
 * Interface représentant les logs d'une ligne de pipeline
 */
export interface RowLog {
  /** Clé d'appariement : plusieurs lignes peuvent partager un `id_video`. */
  row_id: string;
  id_video: string | null;
  row_number: number;
  log_data: Record<string, unknown> | null;
}

/**
 * Interface de réponse pour le lancement de batch
 */
export interface RunBatchResponse {
  batch_id: string;
}

export interface ExcelPreviewRow {
  row_number: number;
  id_video: string;
  type_contenu: string;
  type_publication: string;
  plateforme_cible: string;
  duree_souhaitee: number;
  nom_produit: string;
  probleme_resolu: string;
  date_publication: string | null;
  appel_action: string;
  warnings: string[];
}

export interface ExcelSkippedRow {
  row?: number;
  row_number?: number;
  reason?: string;
  column?: string;
  [key: string]: unknown;
}

/** Écriture corrigée d'office : « 60s » lu comme 60 secondes. */
export interface ImportFix {
  column: string;
  before: string;
  after: string;
  rows: number[];
}

/** Valeur à choisir par l'utilisateur, pour une ou plusieurs lignes. */
export interface ImportIssue {
  column: string;
  kind: 'select' | 'number' | 'text' | 'datetime' | 'time';
  value: string;
  message: string;
  options: string[];
  suggestion: string | null;
  /** Sans réponse, ces lignes sont ignorées. */
  blocking: boolean;
  rows: number[];
  label: string | null;
}

/** Réponses données : numéro de ligne, puis colonne. */
export type ImportCorrections = Record<number, Record<string, string>>;

export interface ExcelValidationResponse {
  valid: boolean;
  total_rows: number;
  valid_rows: number;
  rows: ExcelPreviewRow[];
  skipped_rows: ExcelSkippedRow[];
  errors: string[];
  warnings: string[];
  fixes: ImportFix[];
  issues: ImportIssue[];
}

export interface PipelineReviewRow {
  row_id: string;
  row_number: number;
  id_video: string | null;
  type_publication: string;
  plateforme_cible: string;
  status: string;
  content: string | null;
  caption: string | null;
  date_publication: string | null;
  error_message: string | null;
}

export interface PipelineReview {
  batch_id: string;
  status: string;
  total: number;
  validated: number;
  rows: PipelineReviewRow[];
}

export interface PipelinePreparationStatus {
  batch_id: string;
  status: string;
  generated: number;
  failed: number;
  total: number;
  completed: boolean;
  /** La relecture est finie : le lot est en production ou terminé. */
  confirmed: boolean;
}

// ========================================
// FONCTIONS API PIPELINE V2
// ========================================

/**
 * Lancer un batch de publications depuis un fichier Excel
 * @param file - Fichier Excel à traiter
 * @returns Promise<RunBatchResponse> - ID du batch créé
 */
export const runPipeline = async (file: File, force = false): Promise<RunBatchResponse> => {
  const form = new FormData();
  form.append('file', file);
  if (force) form.append('force', 'true');
  const response = await api.post('/v1/pipeline/run', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data;
};

/** Préparer un batch : génération textuelle uniquement, sans vidéo ni publication. */
export const preparePipeline = async (file: File, corrections: ImportCorrections = {}): Promise<RunBatchResponse> => {
  const form = new FormData();
  form.append('file', file);
  form.append('corrections', JSON.stringify(corrections));
  const response = await api.post('/v1/pipeline/prepare', form, { headers: { 'Content-Type': 'multipart/form-data' } });
  return response.data;
};

export const getPipelineReview = async (batchId: string): Promise<PipelineReview> => (await api.get(`/v1/pipeline/review/${batchId}`)).data;
export const getPipelinePreparationStatus = async (batchId: string): Promise<PipelinePreparationStatus> => (
  await api.get(`/v1/pipeline/review/${batchId}/preparation-status`)
).data;
export const cancelPipelinePreparation = async (batchId: string): Promise<void> => {
  await api.post(`/v1/pipeline/review/${batchId}/cancel`);
};
export const updatePipelineReview = async (rowId: string, content: string): Promise<void> => { await api.patch(`/v1/pipeline/review/${rowId}`, { content }); };
export const regeneratePipelineReview = async (rowId: string): Promise<void> => { await api.post(`/v1/pipeline/review/${rowId}/regenerate`); };
/** Relance la production d'un contenu en échec. */
export const retryPipelineRow = async (rowId: string): Promise<void> => { await api.post(`/v1/pipeline/rows/${rowId}/retry`); };
export const validatePipelineReview = async (rowId: string): Promise<void> => { await api.post(`/v1/pipeline/review/${rowId}/validate`); };
export const confirmPipelineReview = async (batchId: string): Promise<void> => {
  await api.post(`/v1/pipeline/review/${batchId}/confirm`, undefined, { timeout: 30000 });
};

/** Valider un fichier Excel sans créer de batch ni lancer de génération. */
export const validateExcel = async (file: File, corrections: ImportCorrections = {}): Promise<ExcelValidationResponse> => {
  const form = new FormData();
  form.append('file', file);
  form.append('corrections', JSON.stringify(corrections));
  const response = await api.post('/v1/pipeline/validate', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data;
};

/**
 * Consulter le statut courant de chaque ligne du batch
 * @param batchId - ID du batch à interroger
 * @returns Promise<PipelineRowStatus[]> - Statuts des lignes
 */
export const getPipelineStatus = async (batchId: string): Promise<PipelineRowStatus[]> => {
  const response = await api.get(`/v1/pipeline/status/${batchId}`);
  return response.data;
};

/**
 * Récupérer les logs structurés de chaque ligne du batch
 * @param batchId - ID du batch à interroger
 * @returns Promise<RowLog[]> - Logs des lignes
 */
export const getPipelineLogs = async (batchId: string): Promise<RowLog[]> => {
  const response = await api.get(`/v1/pipeline/logs/${batchId}`);
  return response.data;
};

/**
 * Générer l'URL stable du proxy backend pour lire une vidéo Pipeline.
 * Le token est placé en query string car un élément HTML <video> ne peut pas
 * envoyer automatiquement un header Authorization.
 */
export const getVideoStreamProxyUrl = (rowId: string): string => {
  const token = localStorage.getItem('token');
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  return `/api/v1/pipeline/video/${encodeURIComponent(rowId)}/stream${query}`;
};

/**
 * Générer une URL présignée pour le streaming/téléchargement vidéo d'une PipelineRow.
 * Conservé pour compatibilité avec les intégrations existantes.
 */
export const getVideoStreamUrl = async (rowId: string): Promise<{ url: string; expires_at: string }> => {
  const response = await api.get(`/v1/pipeline/video/${rowId}/stream-url`);
  return response.data;
};