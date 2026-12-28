/** Couleurs et images de fond, avec un choix par format de vidéo. */
import { Trash2 } from 'lucide-react';
import type { BackgroundFormat, BackgroundItem, BackgroundSelections } from '../../api/branding';
import ImageUpload from './ImageUpload';

const FORMATS: Array<{ id: BackgroundFormat; label: string }> = [
    { id: 'portrait', label: 'Portrait (TikTok)' },
    { id: 'square', label: 'Carré (Facebook)' },
    { id: 'landscape', label: 'Paysage (YouTube, LinkedIn)' },
];

interface BackgroundSettingsProps {
    backgrounds: BackgroundItem[];
    selections: BackgroundSelections;
    busy: boolean;
    onUpload: (file: File) => void;
    onSelect: (format: BackgroundFormat, id: string | null) => void;
    onDelete: (background: BackgroundItem) => void;
}

const BackgroundSettings = ({ backgrounds, selections, busy, onUpload, onSelect, onDelete }: BackgroundSettingsProps) => (
    <>
        <div className="grid gap-4 sm:grid-cols-3">
            {FORMATS.map(({ id, label }) => (
                <div key={id}>
                    <label htmlFor={`background-${id}`} className="field-label">{label}</label>
                    <select id={`background-${id}`} className="field" value={selections[id] ?? ''} disabled={busy} onChange={(event) => onSelect(id, event.target.value || null)}>
                        <option value="">Couleur unie</option>
                        {backgrounds.map((background) => <option key={background.id} value={background.id}>{background.name || 'Image de fond'}</option>)}
                    </select>
                </div>
            ))}
        </div>
        <ul className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
            {backgrounds.map((background) => {
                const name = background.name || 'Image de fond';
                return (
                    <li key={background.id} className="overflow-hidden rounded-lg border border-gray-200">
                        <img src={background.url} alt="" className="h-24 w-full object-cover" />
                        <div className="flex min-h-11 items-center justify-between gap-2 px-3">
                            <span className="truncate text-sm text-gray-900" title={name}>{name}</span>
                            {!background.is_system && <button type="button" disabled={busy} title="Supprimer" aria-label={`Supprimer ${name}`} onClick={() => onDelete(background)} className="-mr-1.5 rounded-lg p-2 text-gray-500 hover:bg-red-50 hover:text-red-700"><Trash2 className="h-4 w-4" /></button>}
                        </div>
                    </li>
                );
            })}
            <li className="col-span-2 sm:col-span-1"><ImageUpload label="Ajouter un fond" maxMegabytes={10} uploading={busy} onFile={onUpload} /></li>
        </ul>
    </>
);

export default BackgroundSettings;
