/** Lecteur vidéo en fenêtre : la vidéo garde ses proportions et tient toujours dans l'écran. */
import { useState } from 'react';
import { Download } from 'lucide-react';
import { downloadUrl } from '../../utils/download';
import Button from '../Button';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/toastContext';
import VideoPlayback from '../VideoPlayback';

interface VideoPlayerProps {
    /** Adresse du flux, jeton compris. */
    src: string;
    title: string;
    fileName?: string;
    onClose: () => void;
}

const VideoPlayer = ({ src, title, fileName = 'video.mp4', onClose }: VideoPlayerProps) => {
    const notify = useToast();
    const [missing, setMissing] = useState(false);
    const [downloading, setDownloading] = useState(false);

    const handleDownload = async () => {
        setDownloading(true);
        try {
            await downloadUrl(src, fileName);
        } catch {
            notify('La vidéo n’a pas pu être téléchargée.', 'error');
        } finally {
            setDownloading(false);
        }
    };

    return (
        <Modal
            title={title}
            onClose={onClose}
            size="lg"
            footer={(
                <Button variant="outline" onClick={() => void handleDownload()} loading={downloading} disabled={missing}>
                    <Download className="h-4 w-4" aria-hidden="true" /> Télécharger
                </Button>
            )}
        >
            <div className="flex justify-center rounded-lg bg-ink">
                <VideoPlayback src={src} className="max-h-[65vh]" onMissing={setMissing} />
            </div>
        </Modal>
    );
};

export default VideoPlayer;
