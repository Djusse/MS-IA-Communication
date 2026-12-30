/** Questions posées à l'import d'un tableau, et réponses renvoyées au serveur. */
import type { ImportCorrections, ImportIssue } from '../../api/pipeline';

export const COLUMN_LABELS: Record<string, string> = {
    type_contenu: 'Type de contenu',
    type_publication: 'Type de publication',
    plateforme_cible: 'Réseau',
    duree_souhaitee: 'Durée en secondes',
    nom_produit: 'Nom du produit ou du service',
    probleme_resolu: 'Problème résolu',
    solution_proposee: 'Solution proposée',
    benefice_principal: 'Bénéfice principal',
    appel_action: 'Appel à l’action',
    date_publication: 'Date de publication',
    heure_envoi: 'Heure d’envoi',
};

const VALUE_LABELS: Record<string, string> = {
    logiciel: 'Logiciel',
    formation: 'Formation',
    branding_entreprise: 'Entreprise',
    branding_projet: 'Projet client',
    branding_equipe: 'Équipe',
    educatif: 'Éducatif',
    video: 'Vidéo',
    message_linkedin: 'Message LinkedIn',
};
export const valueLabel = (value: string): string => VALUE_LABELS[value] ?? value;

export const issueKey = ({ column, value, rows }: ImportIssue): string => `${column}|${value}|${rows.join()}`;

export const describeRows = (rows: number[]): string => {
    if (rows.length === 1) return `Ligne ${rows[0]}`;
    const shown = rows.slice(0, 6);
    return rows.length > shown.length
        ? `Lignes ${shown.join(', ')} et ${rows.length - shown.length} autres`
        : `Lignes ${rows.slice(0, -1).join(', ')} et ${rows[rows.length - 1]}`;
};

/** Ajoute les réponses, ligne par ligne, à celles déjà données. Une question sans réponse est laissée de côté. */
export const addAnswers = (previous: ImportCorrections, issues: ImportIssue[], answers: Record<string, string>): ImportCorrections => {
    const next: ImportCorrections = { ...previous };
    issues.forEach((issue) => {
        const answer = (answers[issueKey(issue)] ?? issue.suggestion ?? '').trim();
        if (!answer) return;
        issue.rows.forEach((row) => { next[row] = { ...next[row], [issue.column]: answer }; });
    });
    return next;
};
