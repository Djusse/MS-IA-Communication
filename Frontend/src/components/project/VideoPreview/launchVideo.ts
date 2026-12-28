/**
 * Lance la fabrication d'une vidéo pour un projet.
 *
 * La production passe par le même circuit que l'import Excel : on lui envoie
 * donc un classeur d'une ligne, construit à partir des termes validés.
 */
import api from '../../../api/axios';
import type { ProjectDetails } from '../../../api/projects';
import { normalizeContentType, normalizePlatform } from './platform';

/**
 * L'import exige une durée, mais elle ne sert qu'à rédiger un script. Ici le script
 * est déjà validé : la vidéo dure le temps de sa lecture, quelle que soit cette valeur.
 */
const UNUSED_DURATION = 30;

type RowData = Record<string, string | number>;

/** Colonnes Excel dont le nom diffère de celui du terme validé. */
const EXCEL_COLUMNS: Record<string, string> = {
    probleme: 'probleme_resolu',
    solution: 'solution_proposee',
    benefice: 'benefice_principal',
    cta: 'appel_action',
    ton: 'ton_souhaite',
    hashtags: 'hashtags_suggeres',
    preuve: 'preuve_chiffree',
    differentiant: 'argument_differenciant',
};

const readTerms = (raw: unknown): Record<string, unknown> => {
    if (typeof raw !== 'string') return (raw ?? {}) as Record<string, unknown>;
    try {
        return JSON.parse(raw) as Record<string, unknown>;
    } catch {
        return {};
    }
};

export const buildVideoRow = (project: ProjectDetails, scriptVersionId?: string): RowData => {
    const params = project.generation_params;
    const row: RowData = {
        id_video: `${project.id.slice(0, 8)}-v-${(scriptVersionId ?? 'latest').slice(0, 8)}`,
        project_id: project.id,
        type_contenu: normalizeContentType(params?.category),
        type_publication: 'video',
        plateforme_cible: normalizePlatform(project.platforms?.[0]),
        duree_souhaitee: UNUSED_DURATION,
        date_publication: new Date().toISOString().slice(0, 10),
    };
    for (const [key, value] of Object.entries(readTerms(params?.extracted_terms))) {
        const text = String(value ?? '').trim();
        if (text) row[EXCEL_COLUMNS[key] ?? key] = text;
    }
    // L'import exige ces colonnes. Le script étant déjà validé, elles ne servent
    // ici que de métadonnées et ne doivent pas bloquer la fabrication.
    row.nom_produit ||= project.name;
    row.probleme_resolu ||= 'Présenter clairement le besoin du projet';
    row.solution_proposee ||= 'Présenter la solution décrite dans le script validé';
    row.benefice_principal ||= 'Communiquer la valeur du projet';
    row.appel_action ||= 'En savoir plus';
    return row;
};

const toWorkbook = async (row: RowData): Promise<File> => {
    const XLSX = await import('xlsx');
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([row]), 'Sheet1');
    const content = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    return new File([content], `pipeline_${row.id_video}.xlsx`, {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
};

/** Renvoie l'identifiant du lot à suivre. */
export const launchVideo = async (project: ProjectDetails, scriptVersionId?: string): Promise<string> => {
    const form = new FormData();
    form.append('file', await toWorkbook(buildVideoRow(project, scriptVersionId)));
    if (scriptVersionId) form.append('script_version_id', scriptVersionId);
    // Cette étape fabrique la vidéo sans la publier : l'envoi se décide à l'étape suivante.
    form.append('generate_only', 'true');
    form.append('force', 'true');
    const { data } = await api.post<{ batch_id: string }>('/v1/pipeline/run', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data.batch_id;
};
