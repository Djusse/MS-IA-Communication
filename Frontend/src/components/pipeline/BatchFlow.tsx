/** Suite commune à l'import Excel et à Google Sheets : rédaction, relecture, puis suivi. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TestQualityNotice } from '../ui/TestQualityNotice';
import BatchPreparation from './BatchPreparation';
import BatchReviewPanel from './BatchReview';

const BatchFlow = ({ batchId, onCancelled }: { batchId: string; onCancelled: () => void }) => {
    const navigate = useNavigate();
    const [prepared, setPrepared] = useState(false);
    const step = prepared
        ? <BatchReviewPanel batchId={batchId} onConfirmed={() => navigate(`/pipeline/monitor/${batchId}`, { replace: true })} />
        : <BatchPreparation batchId={batchId} onCompleted={() => setPrepared(true)} onConfirmed={() => navigate(`/pipeline/monitor/${batchId}`, { replace: true })} onCancelled={onCancelled} />;
    return (
        <>
            <TestQualityNotice className="mb-6" />
            {step}
        </>
    );
};

export default BatchFlow;
