/** Une scène du script : texte lu par la voix off, enregistré dès que l'on quitte le champ. */
import { useState } from 'react';
import { Check, Loader2, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '../../ui/Modal';

export interface Scene {
    id: string;                    // Identifiant unique de la scène
    index: number;                 // Position de la scène dans le script
    title: string;                 // Titre de la scène
    narration: string;             // Texte de narration (voix off)
    updated_at?: string;           // Date de dernière modification
    is_dirty?: boolean;            // Modification non enregistrée
    duration?: number;             // Durée estimée de la scène (secondes)
}

export type SaveState = 'saving' | 'saved' | 'error';

interface SceneCardProps {
    scene: Scene;
    position: number;
    saveState?: SaveState;
    isDeleting?: boolean;
    onUpdate: (id: string, updates: Partial<Scene>) => void;
    onDelete?: (index: number) => void;
}

const WORDS_PER_SECOND = 2.5;

const SceneCard = ({ scene, position, saveState, isDeleting = false, onUpdate, onDelete }: SceneCardProps) => {
    const [narration, setNarration] = useState(scene.narration);
    const [confirming, setConfirming] = useState(false);
    const words = narration.trim() ? narration.trim().split(/\s+/).length : 0;
    const fieldId = `scene-${scene.id}`;

    return (
        <li className="panel p-5">
            <div className="mb-3 flex items-center gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-sm font-semibold tabular-nums text-brand-700">{position}</span>
                <label htmlFor={fieldId} className="min-w-0 flex-1 truncate font-semibold text-gray-900">{scene.title || `Scène ${position}`}</label>
                <span className="text-sm text-gray-500" role="status">
                    {saveState === 'saving' && <span className="inline-flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Enregistrement</span>}
                    {saveState === 'saved' && <span className="inline-flex items-center gap-1.5 text-emerald-700"><Check className="h-3.5 w-3.5" /> Enregistré</span>}
                    {saveState === 'error' && <span className="text-red-700">Non enregistré</span>}
                </span>
                {onDelete && (
                    <button
                        type="button"
                        onClick={() => setConfirming(true)}
                        disabled={isDeleting}
                        aria-label={`Supprimer la scène ${position}`}
                        className="rounded-lg p-2 text-gray-500 transition-colors hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                    >
                        {isDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </button>
                )}
            </div>
            <textarea
                id={fieldId}
                value={narration}
                rows={3}
                onChange={(event) => setNarration(event.target.value)}
                onBlur={() => {
                    if (narration !== scene.narration || saveState === 'error') onUpdate(scene.id, { narration });
                }}
                placeholder="Texte lu par la voix off"
                className="field resize-y text-base leading-relaxed"
            />
            <p className="mt-2 text-sm tabular-nums text-gray-500">
                {words} mot{words > 1 ? 's' : ''}, environ {Math.max(1, Math.round(words / WORDS_PER_SECOND))} s à l’oral
            </p>
            {confirming && (
                <ConfirmDialog
                    title={`Supprimer la scène ${position} ?`}
                    description="Son texte sera retiré du script. Cette action est définitive."
                    confirmLabel="Supprimer"
                    onClose={() => setConfirming(false)}
                    onConfirm={() => { setConfirming(false); onDelete?.(scene.index); }}
                />
            )}
        </li>
    );
};

export default SceneCard;
