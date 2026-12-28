/** Fait contrôler une publication par Zernio, sans rien publier. */
import { useEffect, useState } from 'react';
import { getVideoHistory, type VideoHistoryItem } from '../../api/videos';
import { testZernioNetwork, type ZernioPlatform } from '../../api/zernio';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import { Modal } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { platformLabel } from '../ui/PlatformIcon';

const ZernioTestDialog = ({ platform, onClose }: { platform: ZernioPlatform; onClose: () => void }) => {
    const [videos, setVideos] = useState<VideoHistoryItem[] | null>(null);
    const [videoId, setVideoId] = useState('');
    const [content, setContent] = useState('Test de publication');
    const [testing, setTesting] = useState(false);
    const [outcome, setOutcome] = useState<{ ok: boolean; message: string } | null>(null);
    const needsVideo = platform === 'tiktok';

    useEffect(() => {
        getVideoHistory()
            .then((items) => {
                const ready = items.filter(({ status }) => status === 'READY');
                setVideos(ready);
                if (needsVideo && ready[0]) setVideoId(String(ready[0].id));
            })
            .catch(() => setVideos([]));
    }, [needsVideo]);

    const handleTest = async () => {
        setTesting(true);
        setOutcome(null);
        try {
            await testZernioNetwork(platform, { content, video_version_id: videoId || undefined });
            setOutcome({ ok: true, message: 'Zernio accepte cette publication. Rien n’a été publié.' });
        } catch (error) {
            setOutcome({ ok: false, message: errorMessage(error, 'Le test n’a pas pu être effectué.') });
        } finally {
            setTesting(false);
        }
    };

    return (
        <Modal
            title={`Tester ${platformLabel(platform)}`}
            description="Zernio contrôle le contenu et vos droits. Rien n’est publié."
            onClose={onClose}
            locked={testing}
            footer={(
                <>
                    <Button variant="outline" onClick={onClose} disabled={testing}>Fermer</Button>
                    <Button onClick={() => void handleTest()} loading={testing} disabled={needsVideo && !videoId}>Lancer le test</Button>
                </>
            )}
        >
            <div className="space-y-4">
                <div>
                    <label htmlFor="zernio-test-video" className="field-label">Vidéo</label>
                    <select id="zernio-test-video" className="field" value={videoId} onChange={(event) => setVideoId(event.target.value)} disabled={!videos}>
                        {(!needsVideo || !videos?.length) && <option value="">{videos && needsVideo ? 'Aucune vidéo prête' : 'Sans vidéo'}</option>}
                        {videos?.map((video) => <option key={video.id} value={video.id}>{video.project_name}, version {video.version}</option>)}
                    </select>
                </div>
                <div>
                    <label htmlFor="zernio-test-text" className="field-label">Texte</label>
                    <textarea id="zernio-test-text" rows={3} className="field resize-y" value={content} onChange={(event) => setContent(event.target.value)} />
                </div>
                {outcome && <Notice tone={outcome.ok ? 'success' : 'danger'}>{outcome.message}</Notice>}
            </div>
        </Modal>
    );
};

export default ZernioTestDialog;
