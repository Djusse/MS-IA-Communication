/** Zone de dépôt d'une image, utilisable au clic comme au glisser-déposer. */
import { useRef, useState, type DragEvent } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { useToast } from '../ui/toastContext';

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

interface ImageUploadProps {
    label: string;
    maxMegabytes: number;
    uploading: boolean;
    onFile: (file: File) => void;
}

const ImageUpload = ({ label, maxMegabytes, uploading, onFile }: ImageUploadProps) => {
    const notify = useToast();
    const input = useRef<HTMLInputElement>(null);
    const [over, setOver] = useState(false);

    const accept = (file?: File) => {
        if (!file) return;
        if (!TYPES.includes(file.type)) notify('Choisissez une image PNG, JPEG, WebP ou SVG.', 'error');
        else if (file.size > maxMegabytes * 1024 * 1024) notify(`L’image dépasse ${maxMegabytes} Mo.`, 'error');
        else onFile(file);
    };

    return (
        <>
            <input ref={input} type="file" accept={TYPES.join(',')} aria-label={label} className="sr-only" tabIndex={-1} onChange={(event) => { accept(event.target.files?.[0]); event.target.value = ''; }} />
            <button
                type="button"
                disabled={uploading}
                onClick={() => input.current?.click()}
                onDragOver={(event: DragEvent) => { event.preventDefault(); setOver(true); }}
                onDragLeave={() => setOver(false)}
                onDrop={(event: DragEvent) => { event.preventDefault(); setOver(false); accept(event.dataTransfer.files[0]); }}
                className={`flex min-h-36 w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 text-center transition-colors ${over ? 'border-brand-500 bg-brand-50' : 'border-gray-300 hover:border-brand-400 hover:bg-gray-50'}`}
            >
                {uploading ? <Loader2 className="h-5 w-5 animate-spin text-brand-600" /> : <Upload className="h-5 w-5 text-gray-500" aria-hidden="true" />}
                <span className="text-sm font-semibold text-gray-900">{uploading ? 'Envoi en cours' : label}</span>
                <span className="text-xs text-gray-500">PNG, JPEG, WebP ou SVG, {maxMegabytes} Mo au plus</span>
            </button>
        </>
    );
};

export default ImageUpload;
