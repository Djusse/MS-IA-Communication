/** Résultat du contrôle d'un classeur : ce qui passera, ce qui sera ignoré et pourquoi. */
import type { ExcelSkippedRow, ExcelValidationResponse } from '../../api/pipeline';
import { formatPlannedDate } from '../../utils/date';
import { Notice } from '../ui/Notice';
import { PlatformIcon, platformLabel } from '../ui/PlatformIcon';
import { ImportFixes } from './ImportReview';

const PREVIEW_ROWS = 10;

/** Lignes écartées, avec la raison de chacune. */
export const SkippedRows = ({ rows, className }: { rows: ExcelSkippedRow[]; className?: string }) => (
    <Notice tone="warning" className={className} title={rows.length > 1 ? `${rows.length} lignes seront ignorées` : 'Une ligne sera ignorée'}>
        <ul className="max-h-40 overflow-y-auto">
            {rows.map((row, index) => <li key={index}>Ligne {row.row ?? row.row_number ?? '?'} : {row.reason ?? 'données non conformes'}</li>)}
        </ul>
    </Notice>
);

const ExcelValidationPreview = ({ result }: { result: ExcelValidationResponse }) => (
    <div className="space-y-4">
        {result.errors.length > 0 && (
            <Notice tone="danger" title="Ce fichier ne peut pas être utilisé">
                {result.errors.map((error) => <p key={error}>{error}</p>)}
            </Notice>
        )}
        <ImportFixes fixes={result.fixes} />
        {/* Tant qu'il reste des choix à faire, ils disent déjà quelles lignes sont en attente. */}
        {result.issues.length === 0 && result.skipped_rows.length > 0 && (
            <SkippedRows rows={result.skipped_rows} />
        )}
        {result.warnings.length > 0 && (
            <Notice tone="info" title="À vérifier">{[...new Set(result.warnings)].map((warning) => <p key={warning}>{warning}</p>)}</Notice>
        )}
        {result.rows.length > 0 && (
            <div className="panel overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="table-head border-b border-gray-200">
                        <tr><th>Contenu</th><th>Offre</th><th>Réseau</th><th>Publication</th></tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200">
                        {result.rows.slice(0, PREVIEW_ROWS).map((row) => (
                            <tr key={row.row_number}>
                                <td className="px-5 py-3 font-medium text-gray-900">{row.id_video || `Ligne ${row.row_number}`}</td>
                                <td className="px-5 py-3 text-gray-600">{row.nom_produit}</td>
                                <td className="whitespace-nowrap px-5 py-3 text-gray-600">
                                    <span className="inline-flex items-center gap-2"><PlatformIcon platform={row.plateforme_cible} />{row.type_publication === 'video' ? `Vidéo ${row.duree_souhaitee} s` : `Message ${platformLabel(row.plateforme_cible)}`}</span>
                                </td>
                                <td className="whitespace-nowrap px-5 py-3 text-gray-600">{formatPlannedDate(row.date_publication) || 'Sans date'}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {result.rows.length > PREVIEW_ROWS && <p className="border-t border-gray-200 px-5 py-3 text-sm text-gray-500">et {result.rows.length - PREVIEW_ROWS} autres</p>}
            </div>
        )}
    </div>
);

export default ExcelValidationPreview;
