/** Attente pendant que l'IA rédige les textes d'un lot. */
import { useEffect, useRef, useState } from 'react';
import { cancelPipelinePreparation, getPipelinePreparationStatus, type PipelinePreparationStatus } from '../../api/pipeline';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import { Notice } from '../ui/Notice';

interface BatchPreparationProps {
    batchId: string;
    onCompleted: () => void;
    /** Le lot a déjà été relu : retour en arrière ou page rechargée. */
    onConfirmed: () => void;
    onCancelled: () => void;
}

const BatchPreparation = ({ batchId, onCompleted, onConfirmed, onCancelled }: BatchPreparationProps) => {
    const [progress, setProgress] = useState<PipelinePreparationStatus | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cancelling, setCancelling] = useState(false);
    const callbacks = useRef({ onCompleted, onConfirmed, onCancelled });
    useEffect(() => { callbacks.current = { onCompleted, onConfirmed, onCancelled }; }, [onCompleted, onConfirmed, onCancelled]);

    useEffect(() => {
        let stopped = false;
        let timer: number | undefined;
        const poll = async () => {
            try {
                const status = await getPipelinePreparationStatus(batchId);
                if (stopped) return;
                if (status.confirmed) return callbacks.current.onConfirmed();
                if (status.status === 'CANCELLED') return callbacks.current.onCancelled();
                setProgress(status);
                setError(null);
                if (status.completed || status.status === 'FAILED') {
                    callbacks.current.onCompleted();
                    return;
                }
            } catch (failure) {
                if (stopped) return;
                setError(errorMessage(failure, 'L’avancement n’a pas pu être lu.'));
            }
            timer = window.setTimeout(() => void poll(), 1500);
        };
        void poll();
        return () => {
            stopped = true;
            window.clearTimeout(timer);
        };
    }, [batchId]);

    const handleCancel = async () => {
        setCancelling(true);
        try {
            await cancelPipelinePreparation(batchId);
            onCancelled();
        } catch (failure) {
            setError(errorMessage(failure, 'La préparation n’a pas pu être annulée.'));
            setCancelling(false);
        }
    };

    const done = (progress?.generated ?? 0) + (progress?.failed ?? 0);
    const total = progress?.total ?? 0;
    const percent = total ? Math.round((done / total) * 100) : 0;

    return (
        <section className="panel p-6 sm:p-10" role="status">
            <h2 className="text-lg font-semibold text-gray-900">Rédaction des textes en cours</h2>
            <p className="mt-1 text-sm text-gray-500">Vous pourrez relire chaque texte avant la fabrication. Rien n’est publié à cette étape.</p>
            <div className="mt-8 flex items-baseline justify-between text-sm">
                <span className="font-medium text-gray-900">{done} sur {total || '…'}</span>
                {Boolean(progress?.failed) && <span className="text-red-700">{progress?.failed} en échec</span>}
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${Math.max(3, percent)}%` }} />
            </div>
            {error && <Notice tone="danger" className="mt-5">{error}</Notice>}
            <Button variant="outline" className="mt-8" onClick={() => void handleCancel()} loading={cancelling}>Annuler</Button>
        </section>
    );
};

export default BatchPreparation;
