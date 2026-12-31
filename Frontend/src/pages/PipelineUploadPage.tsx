/** Créer plusieurs contenus d'un coup à partir d'un classeur Excel. */
import { useRef, useState, type DragEvent } from 'react';
import { ArrowRight, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { preparePipeline, validateExcel, type ExcelValidationResponse, type ImportCorrections } from '../api/pipeline';
import Button from '../components/Button';
import BatchFlow from '../components/pipeline/BatchFlow';
import { downloadExcelTemplate } from '../components/pipeline/excelTemplate';
import ExcelValidationPreview from '../components/pipeline/ExcelValidationPreview';
import ImportReview from '../components/pipeline/ImportReview';
import { Notice } from '../components/ui/Notice';
import { PageHeader } from '../components/ui/PageHeader';
import { useToast } from '../components/ui/toastContext';
import { errorMessage } from '../utils/errors';

const PipelineUploadPage = () => {
    const notify = useToast();
    // Le lot est gardé dans l'adresse : recharger la page ne fait pas perdre la relecture.
    const [searchParams, setSearchParams] = useSearchParams();
    const batchId = searchParams.get('batch');
    const [file, setFile] = useState<File | null>(null);
    const [result, setResult] = useState<ExcelValidationResponse | null>(null);
    const [corrections, setCorrections] = useState<ImportCorrections>({});
    const [reviewed, setReviewed] = useState(false);
    const [checking, setChecking] = useState(false);
    const [starting, setStarting] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const latestCheck = useRef(0);

    const handleFile = async (next: File | undefined) => {
        if (!next) return;
        const check = ++latestCheck.current;
        setResult(null);
        setCorrections({});
        setReviewed(false);
        setError(null);
        if (!/\.xlsx$/i.test(next.name)) {
            setFile(null);
            setError('Choisissez un classeur au format .xlsx.');
            return;
        }
        setFile(next);
        setChecking(true);
        try {
            const outcome = await validateExcel(next);
            if (check === latestCheck.current) setResult(outcome);
        } catch (failure) {
            if (check === latestCheck.current) setError(errorMessage(failure, 'Le fichier n’a pas pu être contrôlé.'));
        } finally {
            if (check === latestCheck.current) setChecking(false);
        }
    };

    const handleCorrections = async (next: ImportCorrections) => {
        if (!file) return;
        const check = ++latestCheck.current;
        setChecking(true);
        setError(null);
        try {
            const outcome = await validateExcel(file, next);
            if (check !== latestCheck.current) return;
            setCorrections(next);
            setResult(outcome);
        } catch (failure) {
            if (check === latestCheck.current) setError(errorMessage(failure, 'Vos choix n’ont pas pu être appliqués.'));
        } finally {
            if (check === latestCheck.current) setChecking(false);
        }
    };

    const handleDrop = (event: DragEvent) => {
        event.preventDefault();
        setDragging(false);
        void handleFile(event.dataTransfer.files[0]);
    };

    const handleStart = async () => {
        if (!file) return;
        setStarting(true);
        setError(null);
        try {
            const { batch_id: id } = await preparePipeline(file, corrections);
            setSearchParams({ batch: id });
        } catch (failure) {
            setError(errorMessage(failure, 'La préparation n’a pas pu démarrer.'));
        } finally {
            setStarting(false);
        }
    };

    return (
        <div className="mx-auto max-w-5xl">
            <PageHeader
                back={{ to: '/dashboard', label: 'Tableau de bord' }}
                title="Importer depuis Excel"
                description="Une ligne du classeur donne une vidéo ou un message. Vous relisez chaque texte avant la fabrication."
                actions={!batchId && (
                    <Button variant="outline" onClick={() => void downloadExcelTemplate().catch(() => notify('Le modèle n’a pas pu être créé.', 'error'))}>
                        <Download className="h-4 w-4" aria-hidden="true" /> Télécharger le modèle
                    </Button>
                )}
            />
            {batchId ? <BatchFlow key={batchId} batchId={batchId} onCancelled={() => setSearchParams({})} /> : (
                <div className="space-y-6">
                    <input ref={inputRef} type="file" accept=".xlsx" className="hidden" aria-label="Classeur Excel" onChange={(event) => { void handleFile(event.target.files?.[0]); event.target.value = ''; }} />
                    <button
                        type="button"
                        onClick={() => inputRef.current?.click()}
                        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                        onDragLeave={() => setDragging(false)}
                        onDrop={handleDrop}
                        className={`flex w-full flex-col items-center rounded-xl border-2 border-dashed px-6 py-14 text-center transition-colors ${dragging ? 'border-brand-500 bg-brand-50' : 'border-gray-300 bg-white hover:border-gray-400'}`}
                    >
                        {file ? <FileSpreadsheet className="h-8 w-8 text-emerald-600" strokeWidth={1.5} aria-hidden="true" /> : <Upload className="h-8 w-8 text-gray-400" strokeWidth={1.5} aria-hidden="true" />}
                        <span className="mt-4 font-semibold text-gray-900">{file?.name ?? 'Déposez votre classeur ici'}</span>
                        <span className="mt-1 text-sm text-gray-500">{file ? 'Cliquez pour en choisir un autre' : 'ou cliquez pour le choisir. Format .xlsx, première feuille uniquement.'}</span>
                    </button>
                    {error && <Notice tone="danger">{error}</Notice>}
                    {checking && !result && <p className="flex items-center justify-center gap-2 text-sm text-gray-500" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Contrôle du fichier</p>}
                    {result && (
                        <>
                            {!reviewed && result.issues.length > 0 && (
                                <ImportReview
                                    issues={result.issues}
                                    corrections={corrections}
                                    validRows={result.valid_rows}
                                    busy={checking}
                                    onApply={(next) => void handleCorrections(next)}
                                    onSkip={() => setReviewed(true)}
                                />
                            )}
                            <ExcelValidationPreview result={reviewed ? { ...result, issues: [] } : result} />
                            {result.valid && (reviewed || result.issues.length === 0) && (
                                <div className="flex justify-end">
                                    <Button size="lg" onClick={() => void handleStart()} loading={starting} loadingText="Démarrage…">
                                        Rédiger {result.valid_rows > 1 ? `les ${result.valid_rows} textes` : 'le texte'} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                                    </Button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}
        </div>
    );
};

export default PipelineUploadPage;
