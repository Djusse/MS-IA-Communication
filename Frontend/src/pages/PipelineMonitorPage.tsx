import { Navigate, useParams } from 'react-router-dom';
import PipelineMonitor from '../components/pipeline/PipelineMonitor';
import { PageHeader } from '../components/ui/PageHeader';

const PipelineMonitorPage = () => {
    const { batchId } = useParams<{ batchId: string }>();
    if (!batchId) return <Navigate to="/dashboard" replace />;
    return (
        <div className="mx-auto max-w-5xl">
            <PageHeader
                back={{ to: '/video-monitor', label: 'Suivi des médias' }}
                title="Production du lot"
                description="Vous pouvez quitter cette page : la production continue sur le serveur."
            />
            <PipelineMonitor batchId={batchId} />
        </div>
    );
};

export default PipelineMonitorPage;
