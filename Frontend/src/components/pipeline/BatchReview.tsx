/** Relecture d'un lot : chaque texte est lu, corrigé et validé avant la fabrication. */
import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, PencilLine, RotateCcw } from 'lucide-react';
import {
    confirmPipelineReview, getPipelineReview, regeneratePipelineReview, updatePipelineReview, validatePipelineReview,
    type PipelineReview, type PipelineReviewRow,
} from '../../api/pipeline';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import { Notice } from '../ui/Notice';
import { PlatformIcon, platformLabel } from '../ui/PlatformIcon';
import { parseReviewScript, serializeReviewScript, type ParsedScene } from './reviewScript';

const isReviewed = ({ status }: PipelineReviewRow) => status === 'REVIEWED';
/** Une légende stockée en JSON est technique, elle n'est pas destinée au lecteur. */
const readableCaption = (caption: string | null) => (caption && !/^\s*[[{]/.test(caption) ? caption : null);

interface RowReviewProps {
    row: PipelineReviewRow;
    /** Recharge le lot, puis passe au contenu suivant. */
    onValidated: () => Promise<void>;
    onReload: () => Promise<void>;
}

const RowReview = ({ row, onValidated, onReload }: RowReviewProps) => {
    const content = row.content ?? '';
    const parsed = parseReviewScript(content).scenes;
    const [scenes, setScenes] = useState<ParsedScene[] | null>(parsed);
    const [text, setText] = useState(content);
    const [editing, setEditing] = useState(false);
    const [busy, setBusy] = useState<'validate' | 'rewrite' | null>(null);
    const [error, setError] = useState<string | null>(null);

    const isEmpty = scenes ? scenes.some(({ narration }) => !narration.trim()) : !text.trim();
    const caption = readableCaption(row.caption);

    const handleValidate = async () => {
        setBusy('validate');
        setError(null);
        try {
            const next = scenes ? serializeReviewScript(content, scenes) : text;
            if (editing && next.trim() !== content.trim()) await updatePipelineReview(row.row_id, next);
            await validatePipelineReview(row.row_id);
            await onValidated();
        } catch (failure) {
            setError(errorMessage(failure, 'Ce texte n’a pas pu être validé.'));
            setBusy(null);
        }
    };

    const handleRewrite = async () => {
        setBusy('rewrite');
        setError(null);
        try {
            await regeneratePipelineReview(row.row_id);
            await onReload();
        } catch (failure) {
            setError(errorMessage(failure, 'Le texte n’a pas pu être réécrit.'));
            setBusy(null);
        }
    };

    const updateScene = (position: number, patch: Partial<ParsedScene>) =>
        setScenes((list) => list?.map((scene) => (scene.position === position ? { ...scene, ...patch } : scene)) ?? null);

    return (
        <section className="panel p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h3 className="text-lg font-semibold text-gray-900">{row.id_video || `Ligne ${row.row_number}`}</h3>
                    <p className="text-sm text-gray-500">{row.type_publication === 'video' ? 'Vidéo' : 'Message'} {platformLabel(row.plateforme_cible)}</p>
                </div>
                {!editing && content && <Button size="sm" variant="outline" onClick={() => setEditing(true)}><PencilLine className="h-4 w-4" aria-hidden="true" /> Modifier</Button>}
            </div>
            {row.error_message && <Notice tone="danger" className="mt-4" title="La rédaction a échoué">{row.error_message}</Notice>}

            <div className="mt-6 space-y-5">
                {scenes?.map((scene) => (editing ? (
                    <div key={scene.position}>
                        <input value={scene.title} onChange={(event) => updateScene(scene.position, { title: event.target.value })} aria-label={`Titre de la scène ${scene.index}`} className="field font-semibold" />
                        <textarea value={scene.narration} onChange={(event) => updateScene(scene.position, { narration: event.target.value })} aria-label={`Texte de la scène ${scene.index}`} rows={3} className="field mt-2 resize-y leading-relaxed" />
                    </div>
                ) : (
                    <div key={scene.position}>
                        <h4 className="text-sm font-semibold text-gray-900">{scene.index}. {scene.title}</h4>
                        <p className="mt-1 max-w-prose whitespace-pre-wrap leading-relaxed text-gray-700">{scene.narration}</p>
                    </div>
                )))}
                {!scenes && content && (editing
                    ? <textarea value={text} onChange={(event) => setText(event.target.value)} aria-label="Texte" rows={14} className="field resize-y leading-relaxed" />
                    : <p className="max-w-prose whitespace-pre-wrap leading-relaxed text-gray-700">{content}</p>)}
                {!content && !row.error_message && <p className="text-sm text-gray-500">Aucun texte n’a été rédigé pour cette ligne.</p>}
            </div>
            {caption && (
                <div className="mt-6 border-t border-gray-200 pt-4">
                    <h4 className="text-sm font-semibold text-gray-900">Légende de la publication</h4>
                    <p className="mt-1 max-w-prose whitespace-pre-wrap text-sm leading-relaxed text-gray-700">{caption}</p>
                </div>
            )}
            {editing && isEmpty && <p className="mt-4 text-sm text-red-700">Chaque scène doit contenir un texte.</p>}
            {error && <Notice tone="danger" className="mt-4">{error}</Notice>}
            <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-gray-200 pt-4">
                <Button variant="ghost" onClick={() => void handleRewrite()} loading={busy === 'rewrite'} loadingText="Réécriture…" disabled={busy !== null}>
                    <RotateCcw className="h-4 w-4" aria-hidden="true" /> Réécrire
                </Button>
                {content && (
                    <Button onClick={() => void handleValidate()} loading={busy === 'validate'} disabled={busy !== null || isEmpty || (isReviewed(row) && !editing)}>
                        <Check className="h-4 w-4" aria-hidden="true" /> {isReviewed(row) && !editing ? 'Validé' : 'Valider ce texte'}
                    </Button>
                )}
            </div>
        </section>
    );
};

const BatchReviewPanel = ({ batchId, onConfirmed }: { batchId: string; onConfirmed: () => void }) => {
    const [review, setReview] = useState<PipelineReview | null>(null);
    const [activeId, setActiveId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [confirming, setConfirming] = useState(false);
    // Change à chaque relecture : l'éditeur repart alors du texte enregistré.
    const [revision, setRevision] = useState(0);

    const load = useCallback(async (goToNext: boolean) => {
        const next = await getPipelineReview(batchId);
        setReview(next);
        setRevision((value) => value + 1);
        if (goToNext) setActiveId((next.rows.find((row) => !isReviewed(row)) ?? next.rows[0])?.row_id ?? null);
    }, [batchId]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- l'état change après la réponse réseau
        load(true).catch((failure) => setError(errorMessage(failure, 'Les textes n’ont pas pu être chargés.')));
    }, [load]);

    const handleConfirm = async () => {
        setConfirming(true);
        setError(null);
        try {
            await confirmPipelineReview(batchId);
            onConfirmed();
        } catch (failure) {
            setError(errorMessage(failure, 'La fabrication n’a pas pu démarrer.'));
            setConfirming(false);
        }
    };

    if (!review) {
        return error
            ? <Notice tone="danger">{error}</Notice>
            : <p className="panel flex items-center justify-center gap-2 py-20 text-sm text-gray-500" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Chargement des textes</p>;
    }
    const active = review.rows.find(({ row_id: id }) => id === activeId);
    const allReviewed = review.total > 0 && review.validated === review.total;

    return (
        <>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h2 className="text-lg font-semibold text-gray-900">Relisez les textes</h2>
                    <p className="text-sm text-gray-500">{review.validated} validé{review.validated > 1 ? 's' : ''} sur {review.total}. La fabrication démarre dès que tout est validé, sans attendre la date de publication.</p>
                </div>
                <Button onClick={() => void handleConfirm()} disabled={!allReviewed} loading={confirming} loadingText="Lancement…">Lancer la fabrication</Button>
            </div>
            {error && <Notice tone="danger" className="mb-5">{error}</Notice>}
            <div className="grid items-start gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
                <ul className="panel max-h-[70vh] overflow-y-auto p-2">
                    {review.rows.map((row) => (
                        <li key={row.row_id}>
                            <button
                                type="button"
                                aria-current={row.row_id === activeId}
                                onClick={() => setActiveId(row.row_id)}
                                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left ${row.row_id === activeId ? 'bg-brand-50' : 'hover:bg-gray-100'}`}
                            >
                                <PlatformIcon platform={row.plateforme_cible} />
                                <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-900">{row.id_video || `Ligne ${row.row_number}`}</span>
                                {isReviewed(row) && <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-label="Validé" />}
                                {row.status === 'FAILED' && <span className="text-xs font-medium text-red-700">Échec</span>}
                            </button>
                        </li>
                    ))}
                </ul>
                {active && <RowReview key={`${active.row_id}-${revision}`} row={active} onValidated={() => load(true)} onReload={() => load(false)} />}
            </div>
        </>
    );
};

export default BatchReviewPanel;
