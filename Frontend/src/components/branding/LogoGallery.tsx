/** Galerie des logos : un seul est utilisé dans les vidéos. */
import { Check, Trash2 } from 'lucide-react';
import type { LogoItem } from '../../api/branding';
import ImageUpload from './ImageUpload';

interface LogoGalleryProps {
    logos: LogoItem[];
    activeId: string | null;
    /** Couleur du fond de la vidéo : un logo blanc reste visible sur sa vignette. */
    backdrop: string;
    busy: boolean;
    onUpload: (file: File) => void;
    onSelect: (id: string) => void;
    onDelete: (logo: LogoItem) => void;
}

const LogoGallery = ({ logos, activeId, backdrop, busy, onUpload, onSelect, onDelete }: LogoGalleryProps) => (
    <ul className="grid gap-4 sm:grid-cols-2">
        {logos.map((logo) => {
            const active = logo.id === activeId;
            const name = logo.name || 'Logo';
            return (
                <li key={logo.id} className={`overflow-hidden rounded-lg border-2 ${active ? 'border-brand-600' : 'border-gray-200'}`}>
                    <button type="button" disabled={busy || active} aria-pressed={active} onClick={() => onSelect(logo.id)} className="block w-full text-left disabled:cursor-default">
                        <span className="flex h-28 items-center justify-center p-4" style={{ backgroundColor: backdrop }}>
                            <img src={logo.url} alt="" className="max-h-full max-w-full object-contain" />
                        </span>
                        <span className="block truncate px-3 pt-2.5 text-sm font-medium text-gray-900">{name}</span>
                    </button>
                    <div className="flex min-h-10 items-center justify-between gap-2 px-3 pb-2">
                        {active
                            ? <span className="inline-flex items-center gap-1 text-sm font-medium text-brand-700"><Check className="h-4 w-4" aria-hidden="true" /> Utilisé</span>
                            : <button type="button" disabled={busy} onClick={() => onSelect(logo.id)} className="rounded text-sm font-medium text-brand-700 hover:underline">Utiliser</button>}
                        {!logo.is_system && (
                            <button type="button" disabled={busy} title="Supprimer" aria-label={`Supprimer ${name}`} onClick={() => onDelete(logo)} className="-mr-1.5 rounded-lg p-2 text-gray-500 hover:bg-red-50 hover:text-red-700"><Trash2 className="h-4 w-4" /></button>
                        )}
                    </div>
                </li>
            );
        })}
        <li><ImageUpload label="Ajouter un logo" maxMegabytes={5} uploading={busy} onFile={onUpload} /></li>
    </ul>
);

export default LogoGallery;
