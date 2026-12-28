/** Aperçu fidèle : l'image vient du moteur qui fabrique les vidéos. */
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { previewBranding, type BackgroundFormat, type BrandingData } from '../../api/branding';

const FORMATS: Array<{ id: BackgroundFormat; label: string; detail: string; ratio: string }> = [
    { id: 'portrait', label: 'Portrait', detail: 'TikTok', ratio: 'aspect-[9/16] max-w-[17rem]' },
    { id: 'square', label: 'Carré', detail: 'Facebook', ratio: 'aspect-square' },
    { id: 'landscape', label: 'Paysage', detail: 'YouTube et LinkedIn', ratio: 'aspect-video' },
];

interface BrandingPreviewProps {
    format: BackgroundFormat;
    onFormatChange: (format: BackgroundFormat) => void;
    /** Champs en cours de saisie. */
    draft: Partial<BrandingData>;
    /** Change quand un logo ou un fond enregistré change. */
    assetsKey: string;
}

const BrandingPreview = ({ format, onFormatChange, draft, assetsKey }: BrandingPreviewProps) => {
    const [picture, setPicture] = useState<{ url: string; format: BackgroundFormat } | null>(null);
    // L'image d'un autre format serait déformée : on attend la bonne.
    const image = picture?.format === format ? picture.url : null;
    const content = JSON.stringify(draft);
    const request = `${format}|${assetsKey}|${content}`;
    /** Demande à laquelle répond l'image affichée, et son échec éventuel. */
    const [answered, setAnswered] = useState<{ request: string; failed: boolean } | null>(null);
    const loading = answered?.request !== request;
    const failed = Boolean(answered?.failed);
    const active = FORMATS.find(({ id }) => id === format) ?? FORMATS[0];

    useEffect(() => {
        const controller = new AbortController();
        // Petite pause pour ne pas demander une image à chaque lettre saisie.
        const timer = window.setTimeout(() => {
            previewBranding(format, JSON.parse(content), controller.signal)
                .then((blob) => {
                    setPicture({ url: URL.createObjectURL(blob), format });
                    setAnswered({ request, failed: false });
                })
                .catch(() => {
                    if (!controller.signal.aborted) setAnswered({ request, failed: true });
                });
        }, 350);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [format, content, request]);

    useEffect(() => () => { if (picture) URL.revokeObjectURL(picture.url); }, [picture]);

    return (
        <section className="panel p-5" aria-label="Aperçu de la vidéo">
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-gray-100 p-1">
                {FORMATS.map(({ id, label }) => (
                    <button key={id} type="button" aria-pressed={id === format} onClick={() => onFormatChange(id)} className={`rounded-md px-2 py-1.5 text-sm font-medium ${id === format ? 'bg-white text-gray-900 shadow-card' : 'text-gray-600 hover:text-gray-900'}`}>{label}</button>
                ))}
            </div>
            <div className={`relative mx-auto mt-4 w-full overflow-hidden rounded-lg bg-ink ${active.ratio}`}>
                {image && !failed && <img src={image} alt={`Aperçu au format ${active.label.toLowerCase()}`} className="h-full w-full object-cover" />}
                {loading && <span role="status" className="absolute right-3 top-3 rounded-full bg-ink/70 p-1.5 text-white"><Loader2 className="h-4 w-4 animate-spin" /><span className="sr-only">Mise à jour de l’aperçu</span></span>}
                {failed && !loading && <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-gray-300">L’aperçu n’est pas disponible pour le moment.</p>}
            </div>
            <p className="mt-3 text-center text-sm text-gray-500">{active.detail}. Même disposition à toutes les qualités.</p>
        </section>
    );
};

export default BrandingPreview;
