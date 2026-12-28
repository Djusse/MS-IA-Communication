/** Lecteur vidéo en fenêtre : la vidéo garde ses proportions et tient toujours dans l'écran. */
import { useState } from 'react';
import { Download } from 'lucide-react';
import { downloadUrl } from '../../utils/download';
import Button from '../Button';
import { Modal } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { useToast } from '../ui/toastContext';

interface VideoPlayerProps {
    /** Adresse du flux, jeton compris. */
    src: string;
    title: string;
    fileName?: string;
    onClose: () => void;
}

const VideoPlayer = ({ src, title, fileName = 'video.mp4', onClose }: VideoPlayerProps) => {
    const notify = useToast();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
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
                <Button variant="outline" onClick={() => void handleDownload()} loading={downloading} disabled={failed}>
                    <Download className="h-4 w-4" aria-hidden="true" /> Télécharger
                </Button>
            )}
        >
            {failed ? (
                <Notice
                    tone="danger"
                    title="La vidéo ne peut pas être lue"
                    action={<Button size="sm" variant="outline" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Réessayer</Button>}
                >
                    Le fichier est introuvable ou le stockage ne répond pas.
                </Notice>
            ) : (
                <video
                    key={attempt}
                    src={src}
                    controls
                    playsInline
                    className="mx-auto max-h-[65vh] max-w-full rounded-lg bg-black"
                    onError={() => setFailed(true)}
                />
            )}
        </Modal>
    );
};

export default VideoPlayer;
