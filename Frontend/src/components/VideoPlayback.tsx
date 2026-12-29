/**
 * Lecteur vidéo qui réessaie seul : une coupure de réseau passagère ne doit pas
 * faire croire que le fichier a disparu.
 */
import { useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import Button from './Button';

const RETRY_DELAYS = [1000, 3000, 6000];

type Failure = 'missing' | 'unreachable';

/** Demande un seul octet : le serveur répond 404 quand le fichier n'existe vraiment plus. */
const findFailure = async (src: string): Promise<Failure> => {
    try {
        const { status } = await fetch(src, { headers: { Range: 'bytes=0-0' } });
        return status === 404 ? 'missing' : 'unreachable';
    } catch {
        return 'unreachable';
    }
};

interface VideoPlaybackProps {
    /** Adresse du flux, jeton compris. */
    src: string;
    className?: string;
    /** Appelé quand le fichier n'existe plus, puis avec `false` s'il redevient lisible. */
    onMissing?: (missing: boolean) => void;
}

const VideoPlayback = ({ src, className = '', onMissing }: VideoPlaybackProps) => {
    const [attempt, setAttempt] = useState(0);
    const [waiting, setWaiting] = useState(false);
    const [failure, setFailure] = useState<Failure | null>(null);
    const position = useRef(0);
    const timer = useRef<number | undefined>(undefined);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            window.clearTimeout(timer.current);
        };
    }, []);

    const handleError = async () => {
        setWaiting(true);
        const reason = await findFailure(src);
        if (!mounted.current) return;
        if (reason === 'missing' || attempt >= RETRY_DELAYS.length) {
            setWaiting(false);
            setFailure(reason);
            if (reason === 'missing') onMissing?.(true);
            return;
        }
        timer.current = window.setTimeout(() => {
            setAttempt(attempt + 1);
            setWaiting(false);
        }, RETRY_DELAYS[attempt]);
    };

    const restart = () => {
        setFailure(null);
        setAttempt(0);
        onMissing?.(false);
    };

    if (waiting) {
        return <p role="status" className="flex items-center justify-center gap-2 py-24 text-sm text-gray-300"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Chargement de la vidéo</p>;
    }
    if (failure) {
        return (
            <div role="alert" className="flex flex-col items-center gap-4 px-6 py-20 text-center text-sm text-gray-300">
                <p className="max-w-sm">
                    {failure === 'missing'
                        ? 'Le fichier vidéo n’existe plus. Vous pouvez refaire la vidéo.'
                        : 'La vidéo n’a pas pu être chargée. Elle n’est pas perdue : vérifiez votre connexion, puis réessayez.'}
                </p>
                <Button size="sm" variant="outline" onClick={restart}><RotateCcw className="h-4 w-4" aria-hidden="true" /> Réessayer</Button>
            </div>
        );
    }
    return (
        <video
            key={attempt}
            src={src}
            controls
            playsInline
            className={`max-w-full rounded-lg bg-black ${className}`}
            // Une coupure en cours de lecture reprend là où elle s'est produite.
            onLoadedMetadata={(event) => { if (position.current) event.currentTarget.currentTime = position.current; }}
            onTimeUpdate={(event) => { position.current = event.currentTarget.currentTime; }}
            onError={() => void handleError()}
        />
    );
};

export default VideoPlayback;
