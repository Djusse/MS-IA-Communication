/** Suit les lignes d'un lot jusqu'à ce qu'elles soient toutes terminées. */
import { useCallback, useEffect, useState } from 'react';
import { getPipelineStatus, type PipelineRowStatus } from '../../api/pipeline';
import { errorMessage } from '../../utils/errors';
import { isFinal, isWaitingForDate } from './rowStatus';

const ACTIVE_DELAY = 2000;
/** Un contenu prêt peut attendre sa date des jours : on vérifie sans insister. */
const IDLE_DELAY = 30000;

interface BatchState {
    batchId: string | null;
    rows: PipelineRowStatus[] | null;
    error: string | null;
}

export const useBatchRows = (batchId: string | null) => {
    const [state, setState] = useState<BatchState>({ batchId, rows: null, error: null });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!batchId) return undefined;
        let stopped = false;
        let timer: number | undefined;

        const poll = async () => {
            let delay: number | null = ACTIVE_DELAY;
            try {
                const rows = await getPipelineStatus(batchId);
                if (stopped) return;
                setState({ batchId, rows, error: null });
                if (rows.every(({ status }) => isFinal(status))) delay = null;
                else if (rows.every(({ status, current_step: step }) => isFinal(status) || isWaitingForDate(status, step))) delay = IDLE_DELAY;
            } catch (error) {
                if (stopped) return;
                delay = ACTIVE_DELAY * 4;
                setState((previous) => ({
                    batchId,
                    rows: previous.batchId === batchId ? previous.rows : null,
                    error: errorMessage(error, 'Le suivi est momentanément indisponible.'),
                }));
            }
            if (delay) timer = window.setTimeout(() => void poll(), delay);
        };

        void poll();
        return () => {
            stopped = true;
            window.clearTimeout(timer);
        };
    }, [batchId, attempt]);

    const refresh = useCallback(() => setAttempt((value) => value + 1), []);
    const isCurrent = state.batchId === batchId;
    return { rows: isCurrent ? state.rows : null, error: isCurrent ? state.error : null, refresh };
};
