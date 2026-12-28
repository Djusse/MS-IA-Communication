/** Classeur d'exemple, prêt à remplir, avec les colonnes attendues par l'import. */
import { saveBlob } from '../../utils/download';

const inDays = (days: number): string => {
    const date = new Date(Date.now() + days * 86_400_000);
    return `${date.toISOString().slice(0, 10)} 09:00`;
};

const EXAMPLE = {
    id_video: 'exemple-1',
    type_contenu: 'logiciel',
    type_publication: 'video',
    plateforme_cible: 'TikTok',
    duree_souhaitee: 30,
    nom_produit: 'Nom de votre offre',
    probleme_resolu: 'Le problème que rencontre votre client',
    solution_proposee: 'Ce que votre offre change pour lui',
    benefice_principal: 'Le résultat concret obtenu',
    appel_action: 'Écrivez-nous sur WhatsApp',
    preuve_chiffree: '',
    argument_differenciant: '',
    ton_souhaite: 'direct',
    hashtags_suggeres: '#Megasoft',
};

const GUIDE = [
    ['Colonne', 'Valeurs acceptées'],
    ['type_contenu', 'logiciel, formation, branding_entreprise, branding_projet, branding_equipe, educatif'],
    ['type_publication', 'video, message_linkedin'],
    ['plateforme_cible', 'TikTok, Facebook, LinkedIn, YouTube'],
    ['duree_souhaitee', '15, 30 ou 60 (secondes)'],
    ['date_publication', 'AAAA-MM-JJ HH:MM ou JJ/MM/AAAA HH:MM'],
    ['ton_souhaite', 'Libre et facultatif, par exemple direct, rassurant ou inspirant'],
    ['id_video, preuve_chiffree, argument_differenciant, hashtags_suggeres', 'Facultatif'],
];

export const downloadExcelTemplate = async (): Promise<void> => {
    const XLSX = await import('xlsx');
    const book = XLSX.utils.book_new();
    // L'import ne lit que la première feuille : le guide vient donc après.
    const sheet = XLSX.utils.json_to_sheet([{ ...EXAMPLE, date_publication: inDays(1) }]);
    sheet['!cols'] = Object.keys(EXAMPLE).map((key) => ({ wch: Math.max(18, key.length + 2) }));
    XLSX.utils.book_append_sheet(book, sheet, 'Contenus');
    const guide = XLSX.utils.aoa_to_sheet(GUIDE);
    guide['!cols'] = [{ wch: 40 }, { wch: 90 }];
    XLSX.utils.book_append_sheet(book, guide, 'Guide');
    const content = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    saveBlob(new Blob([content], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'modele-contenus.xlsx');
};
