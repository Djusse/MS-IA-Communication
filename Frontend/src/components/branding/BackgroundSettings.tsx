/** Fond des vidéos : on choisit un format, puis l'image ou la couleur qu'il utilise. */
import { type ReactNode } from 'react';
import { Check, Trash2 } from 'lucide-react';
import type { BackgroundFormat, BackgroundItem, BackgroundSelections } from '../../api/branding';
import BackgroundThumbnail from './BackgroundThumbnail';
import ImageUpload from './ImageUpload';

const FORMATS: Array<{ id: BackgroundFormat; label: string; networks: string; shape: string }> = [
    { id: 'portrait', label: 'Portrait', networks: 'TikTok', shape: 'aspect-[9/16] h-28' },
    { id: 'square', label: 'Carré', networks: 'Facebook', shape: 'aspect-square h-20 sm:h-24' },
    { id: 'landscape', label: 'Paysage', networks: 'YouTube, LinkedIn', shape: 'aspect-video w-full max-w-[9rem]' },
];

const nameOf = (background: BackgroundItem) => background.name || 'Image de fond';

interface BackgroundSettingsProps {
    backgrounds: BackgroundItem[];
    selections: BackgroundSelections;
    /** Couleur utilisée quand aucun fond n'est choisi. */
    color: string;
    format: BackgroundFormat;
    busy: boolean;
    onFormatChange: (format: BackgroundFormat) => void;
    onUpload: (file: File) => void;
    onSelect: (id: string | null) => void;
    onSelectAll: (id: string | null) => void;
    onDelete: (background: BackgroundItem) => void;
}

const BackgroundSettings = ({ backgrounds, selections, color, format, busy, onFormatChange, onUpload, onSelect, onSelectAll, onDelete }: BackgroundSettingsProps) => {
    const current = FORMATS.find(({ id }) => id === format) ?? FORMATS[0];
    const chosen = (id: BackgroundFormat) => backgrounds.find((background) => background.id === selections[id]);
    const selectedId = chosen(format)?.id ?? null;

    const tile = (id: string | null, name: string, picture: ReactNode, remove?: () => void) => {
        const active = id === selectedId;
        return (
            <li key={id ?? 'color'} className="relative">
                <button
                    type="button"
                    disabled={busy}
                    aria-pressed={active}
                    onClick={() => { if (!active) onSelect(id); }}
                    className={`block w-full overflow-hidden rounded-lg border-2 text-left transition-colors ${active ? 'border-brand-600' : 'border-gray-200 hover:border-gray-400'}`}
                >
                    <span className="block h-32">{picture}</span>
                    <span className={`block truncate border-t border-gray-200 py-2.5 pl-3 text-sm font-medium text-gray-900 ${remove ? 'pr-11' : 'pr-3'}`} title={name}>{name}</span>
                </button>
                {active && <span className="pointer-events-none absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-white ring-2 ring-white"><Check className="h-3.5 w-3.5" aria-hidden="true" /></span>}
                {remove && <button type="button" disabled={busy} title="Supprimer" aria-label={`Supprimer ${name}`} onClick={remove} className="absolute bottom-1.5 right-1.5 rounded-lg p-2 text-gray-500 hover:bg-red-50 hover:text-red-700"><Trash2 className="h-4 w-4" /></button>}
            </li>
        );
    };

    return (
        <>
            <div className="grid grid-cols-3 gap-2 sm:gap-3" role="group" aria-label="Format à régler">
                {FORMATS.map(({ id, label, networks, shape }) => {
                    const background = chosen(id);
                    const active = id === format;
                    return (
                        <button
                            key={id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => onFormatChange(id)}
                            className={`flex flex-col items-center rounded-xl border px-2 pb-3 pt-4 text-center transition-colors sm:px-4 ${active ? 'border-brand-600 bg-brand-50' : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'}`}
                        >
                            <span className="flex h-28 w-full items-center justify-center">
                                <span className={`block overflow-hidden rounded-md shadow-pop ${shape}`} style={{ backgroundColor: color }}>
                                    {background && <BackgroundThumbnail background={background} />}
                                </span>
                            </span>
                            <span className={`mt-3 text-sm font-semibold ${active ? 'text-brand-800' : 'text-gray-900'}`}>{label}</span>
                            <span className="text-xs text-gray-500">{networks}</span>
                        </button>
                    );
                })}
            </div>

            <div className="mb-3 mt-6 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-gray-900">Fond du format {current.label.toLowerCase()}</h3>
                <button
                    type="button"
                    disabled={busy || FORMATS.every(({ id }) => (chosen(id)?.id ?? null) === selectedId)}
                    onClick={() => onSelectAll(selectedId)}
                    className="rounded text-sm font-medium text-brand-700 hover:underline disabled:text-gray-400 disabled:no-underline"
                >
                    Utiliser pour les trois formats
                </button>
            </div>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {backgrounds.map((background) => tile(
                    background.id,
                    nameOf(background),
                    <BackgroundThumbnail background={background} />,
                    background.is_system ? undefined : () => onDelete(background),
                ))}
                {tile(null, 'Couleur unie', <span className="block h-full w-full" style={{ backgroundColor: color }} />)}
            </ul>
            <div className="mt-3"><ImageUpload label="Ajouter un fond" maxMegabytes={10} uploading={busy} onFile={onUpload} /></div>
        </>
    );
};

export default BackgroundSettings;
