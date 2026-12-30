/** Créer des contenus à partir d'une feuille Google. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { googleSheetsApi, type GoogleConnection, type GoogleSheetsResult } from '../api/googleSheetsApi';
import type { ImportCorrections } from '../api/pipeline';
import Button from '../components/Button';
import BatchFlow from '../components/pipeline/BatchFlow';
import ImportReview, { ImportFixes } from '../components/pipeline/ImportReview';
import AutoPublishPanel from '../components/sheets/AutoPublishPanel';
import { SkippedRows } from '../components/pipeline/ExcelValidationPreview';
import { ConfirmDialog } from '../components/ui/Modal';
import { Notice } from '../components/ui/Notice';
import { PageHeader } from '../components/ui/PageHeader';
import { PlatformIcon, platformLabel } from '../components/ui/PlatformIcon';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/toastContext';
import { openAuthPopup, savePendingOAuth } from '../utils/authPopup';
import { formatDateTime, formatPlannedDate } from '../utils/date';
import { errorMessage } from '../utils/errors';

const STORAGE_KEY = 'megaFlow_spreadsheetId';
const DEFAULT_RANGE = 'A:AF';
type SheetData = NonNullable<GoogleSheetsResult['data']>;

const GoogleSheetsPage = () => {
    const notify = useToast();
    const [searchParams, setSearchParams] = useSearchParams();
    const batchId = searchParams.get('batch');

    const [connection, setConnection] = useState<GoogleConnection | null | undefined>(undefined);
    const [link, setLink] = useState(() => localStorage.getItem(STORAGE_KEY) ?? '');
    const [range, setRange] = useState(DEFAULT_RANGE);
    const [data, setData] = useState<SheetData | null>(null);
    const [corrections, setCorrections] = useState<ImportCorrections>({});
    const [reviewed, setReviewed] = useState(false);
    const [selected, setSelected] = useState<number[]>([]);
    const [busy, setBusy] = useState<'connect' | 'read' | 'start' | 'disconnect' | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [confirmDisconnect, setConfirmDisconnect] = useState(false);

    const spreadsheetId = googleSheetsApi.extractSpreadsheetId(link) || link.trim();

    const loadConnection = useCallback(async () => {
        try {
            const { connections } = await googleSheetsApi.getConnections();
            setConnection(connections?.find(({ is_active: active }) => active) ?? connections?.[0] ?? null);
        } catch (failure) {
            setConnection(null);
            setError(errorMessage(failure, 'La connexion Google n’a pas pu être vérifiée.'));
        }
    }, []);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- l'état change après la réponse réseau
        void loadConnection();
    }, [loadConnection]);

    const run = async (step: NonNullable<typeof busy>, task: () => Promise<void>, fallback: string) => {
        setBusy(step);
        setError(null);
        try {
            await task();
        } catch (failure) {
            setError(errorMessage(failure, fallback));
        } finally {
            setBusy(null);
        }
    };

    const handleConnect = () => run('connect', async () => {
        const outcome = await openAuthPopup(async () => {
            const { auth_url: url, state, code_verifier: codeVerifier } = await googleSheetsApi.getAuthUrl();
            savePendingOAuth({ provider: 'google', state, codeVerifier });
            return url;
        });
        if (outcome && !outcome.ok) throw new Error(outcome.message);
        await loadConnection();
    }, 'Google n’a pas pu être connecté.');

    const readSheet = (answers: ImportCorrections) => run('read', async () => {
        const result = await googleSheetsApi.validateSpreadsheetData(spreadsheetId, range.trim() || DEFAULT_RANGE, answers);
        const reasons = result.data?.errors ?? [];
        if (!result.data || reasons.length > 0) throw new Error(reasons.join(' ') || result.error || 'La feuille n’a pas pu être lue.');
        localStorage.setItem(STORAGE_KEY, spreadsheetId);
        setCorrections(answers);
        setReviewed(false);
        setData(result.data);
        setSelected(result.data.rows.map(({ row_number: number }) => number));
    }, 'La feuille n’a pas pu être lue.');

    const handleRead = (event: FormEvent) => {
        event.preventDefault();
        void readSheet({});
    };

    const handleStart = () => run('start', async () => {
        const response = await googleSheetsApi.processSpreadsheetData(spreadsheetId, range.trim() || DEFAULT_RANGE, selected, corrections);
        if (!response.batch_id) throw new Error(response.errors?.[0] ?? 'Aucune ligne à traiter.');
        setSearchParams({ batch: response.batch_id });
    }, 'La préparation n’a pas pu démarrer.');

    const handleDisconnect = () => run('disconnect', async () => {
        if (connection) await googleSheetsApi.deleteConnection(connection.id);
        setConfirmDisconnect(false);
        setData(null);
        await loadConnection();
        notify('Google est déconnecté.');
    }, 'Google n’a pas pu être déconnecté.');

    if (batchId) {
        return (
            <div className="mx-auto max-w-5xl">
                <PageHeader back={{ to: '/dashboard', label: 'Tableau de bord' }} title="Importer depuis Google Sheets" />
                <BatchFlow key={batchId} batchId={batchId} onCancelled={() => setSearchParams({})} />
            </div>
        );
    }

    const isConnected = Boolean(connection?.is_active);
    const pending = !reviewed && Boolean(data?.issues.length);
    return (
        <div className="mx-auto max-w-5xl">
            <PageHeader
                back={{ to: '/dashboard', label: 'Tableau de bord' }}
                title="Importer depuis Google Sheets"
                description="Une ligne de la feuille donne une vidéo ou un message. Les colonnes sont les mêmes que celles du modèle Excel."
            />
            <div className="space-y-6">
                {error && <Notice tone="danger">{error}</Notice>}
                <section className="panel flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
                    <div>
                        <h2 className="flex items-center gap-3 font-semibold text-gray-900">
                            Compte Google
                            {connection && <StatusPill tone={isConnected ? 'success' : 'warning'}>{isConnected ? 'Connecté' : 'À reconnecter'}</StatusPill>}
                        </h2>
                        <p className="mt-1 text-sm text-gray-500">{isConnected ? `Connecté depuis le ${formatDateTime(connection?.created_at)}` : 'Autorisez la lecture de vos feuilles.'}</p>
                    </div>
                    {connection === undefined
                        ? <Loader2 className="h-5 w-5 animate-spin text-gray-400" aria-label="Vérification" />
                        : isConnected
                            ? <Button variant="ghost" onClick={() => setConfirmDisconnect(true)}>Déconnecter</Button>
                            : <Button onClick={() => void handleConnect()} loading={busy === 'connect'} loadingText="Connexion en cours…">Connecter Google</Button>}
                </section>

                {isConnected && (
                    <form onSubmit={handleRead} className="panel p-5 sm:p-6">
                        <div className="grid gap-4 sm:grid-cols-[1fr_9rem_auto] sm:items-end">
                            <div>
                                <label htmlFor="sheet-link" className="field-label">Lien de la feuille</label>
                                <input id="sheet-link" className="field" required value={link} onChange={(event) => { setLink(event.target.value); setData(null); }} placeholder="https://docs.google.com/spreadsheets/d/…" />
                            </div>
                            <div>
                                <label htmlFor="sheet-range" className="field-label">Colonnes</label>
                                <input id="sheet-range" className="field" value={range} onChange={(event) => { setRange(event.target.value); setData(null); }} />
                            </div>
                            <Button type="submit" loading={busy === 'read'} loadingText="Lecture…" className="min-h-[2.75rem]">Lire la feuille</Button>
                        </div>
                    </form>
                )}

                {data && pending && (
                    <ImportReview
                        issues={data.issues}
                        corrections={corrections}
                        validRows={data.valid_rows}
                        busy={busy === 'read'}
                        onApply={(answers) => void readSheet(answers)}
                        onSkip={() => setReviewed(true)}
                    />
                )}
                {data && <ImportFixes fixes={data.fixes} />}
                {data && data.rows.length > 0 && (
                    <section className="panel">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-5 py-4 sm:px-6">
                            <h2 className="font-semibold text-gray-900">{data.valid_rows > 1 ? `${data.valid_rows} lignes prêtes` : `${data.valid_rows} ligne prête`} sur {data.total_rows}</h2>
                            {!pending && <Button onClick={() => void handleStart()} disabled={!selected.length} loading={busy === 'start'} loadingText="Démarrage…">
                                Rédiger {selected.length} texte{selected.length > 1 ? 's' : ''} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                            </Button>}
                        </div>
                        {!pending && Boolean(data.skipped_rows?.length) && <SkippedRows rows={data.skipped_rows ?? []} className="m-5" />}
                        {data.warnings.length > 0 && <Notice tone="warning" className="m-5">{data.warnings.map((warning) => <p key={warning}>{warning}</p>)}</Notice>}
                        <div className="max-h-[30rem] overflow-auto">
                            <table className="w-full text-sm">
                                <thead className="table-head sticky top-0 border-b border-gray-200 bg-white">
                                    <tr>
                                        <th><input type="checkbox" aria-label="Tout sélectionner" className="h-4 w-4 accent-primary" checked={data.rows.length > 0 && selected.length === data.rows.length} onChange={(event) => setSelected(event.target.checked ? data.rows.map(({ row_number: number }) => number) : [])} /></th>
                                        <th>Contenu</th><th>Offre</th><th>Réseau</th><th>Publication</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200">
                                    {data.rows.map((row) => (
                                        <tr key={row.row_number}>
                                            <td className="px-5 py-3"><input type="checkbox" aria-label={`Ligne ${row.row_number}`} className="h-4 w-4 accent-primary" checked={selected.includes(row.row_number)} onChange={(event) => setSelected((list) => (event.target.checked ? [...list, row.row_number] : list.filter((number) => number !== row.row_number)))} /></td>
                                            <td className="px-5 py-3 font-medium text-gray-900">{row.id_video || `Ligne ${row.row_number}`}</td>
                                            <td className="px-5 py-3 text-gray-600">{row.nom_produit}</td>
                                            <td className="whitespace-nowrap px-5 py-3 text-gray-600"><span className="inline-flex items-center gap-2"><PlatformIcon platform={row.plateforme_cible} />{row.type_publication === 'video' ? 'Vidéo' : 'Message'} {platformLabel(row.plateforme_cible)}</span></td>
                                            <td className="whitespace-nowrap px-5 py-3 text-gray-600">{formatPlannedDate(row.date_publication) || 'Sans date'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>
                )}
                {isConnected && spreadsheetId && <AutoPublishPanel key={spreadsheetId} spreadsheetId={spreadsheetId} rangeName={range} />}
            </div>
            {confirmDisconnect && (
                <ConfirmDialog
                    title="Déconnecter Google ?"
                    description="Vos feuilles ne pourront plus être lues, et les automatisations s’arrêteront."
                    confirmLabel="Déconnecter"
                    loading={busy === 'disconnect'}
                    onConfirm={() => void handleDisconnect()}
                    onClose={() => setConfirmDisconnect(false)}
                />
            )}
        </div>
    );
};

export default GoogleSheetsPage;
