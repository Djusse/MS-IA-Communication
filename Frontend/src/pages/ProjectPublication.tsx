import { useEffect } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import PublicationManager from '../components/project/Publication/PublicationManager';
import { canNavigateTo, useProjectState } from '../hooks/useProjectState';

const ProjectPublication = () => {
    const { projectId = '' } = useParams<{ projectId: string }>();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const { state } = useProjectState(projectId);

    useEffect(() => {
        if (state.isLoading || state.error || canNavigateTo('publication', state)) return;
        const step = state.publicationType === 'message_linkedin' ? 'terms' : 'video';
        navigate(`/projects/${projectId}/${step}`, { replace: true });
    }, [state, projectId, navigate]);

    return (
        <PublicationManager
            state={state}
            videoVersionId={searchParams.get('rowId') ?? searchParams.get('sequenceId') ?? undefined}
            onFinish={() => navigate(`/projects/${projectId}/summary`)}
        />
    );
};

export default ProjectPublication;
