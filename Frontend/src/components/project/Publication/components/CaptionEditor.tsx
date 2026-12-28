/** Titre, texte et hashtags de la publication, avec les limites du réseau choisi. */
import { useId, type ReactNode } from 'react';
import { Copy, Sparkles } from 'lucide-react';
import { copyText } from '../../../../utils/clipboard';
import Button from '../../../Button';
import { useToast } from '../../../ui/toastContext';
import { countHashtags, counterLevel, type PlatformLimit } from '../utils/platformLimits';

interface CaptionEditorProps {
    caption: string;
    hashtags: string;
    title: string;
    onCaptionChange: (value: string) => void;
    onHashtagsChange: (value: string) => void;
    onTitleChange: (value: string) => void;
    limit: PlatformLimit;
    isGenerating: boolean;
    /** Absent quand aucune vidéo n'est rattachée : l'IA rédige à partir d'elle. */
    onGenerate?: () => void;
    disabled: boolean;
}

const LEVELS = { safe: 'text-gray-500', warning: 'text-amber-700', danger: 'font-semibold text-red-700' };

const Field = ({ label, count, max, unit = '', children }: {
    label: string; count: number; max: number; unit?: string; children: (id: string) => ReactNode;
}) => {
    const id = useId();
    return (
        <div>
            <div className="flex items-baseline justify-between gap-4">
                <label htmlFor={id} className="field-label">{label}</label>
                <span className={`text-xs tabular-nums ${LEVELS[counterLevel(count, max)]}`}>{count} / {max}{unit}</span>
            </div>
            {children(id)}
        </div>
    );
};

const CaptionEditor = ({
    caption, hashtags, title, onCaptionChange, onHashtagsChange, onTitleChange, limit, isGenerating, onGenerate, disabled,
}: CaptionEditorProps) => {
    const notify = useToast();
    // Seul YouTube a un titre : sa limite principale porte sur le titre, la seconde sur la description.
    const hasTitle = limit.primaryKey === 'title';

    const handleCopy = async () => {
        const copied = await copyText([caption, hashtags].filter(Boolean).join('\n\n'));
        notify(copied ? 'Texte copié.' : 'Le navigateur a refusé la copie. Sélectionnez le texte à la main.', copied ? 'success' : 'error');
    };

    return (
        <section className="panel p-5 sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-semibold text-gray-900">Texte de la publication</h2>
                <div className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => void handleCopy()} disabled={!caption}><Copy className="h-4 w-4" aria-hidden="true" /> Copier</Button>
                    {onGenerate && (
                        <Button size="sm" variant="secondary" onClick={onGenerate} loading={isGenerating} loadingText="Rédaction…" disabled={disabled}>
                            <Sparkles className="h-4 w-4" aria-hidden="true" /> Rédiger avec l’IA
                        </Button>
                    )}
                </div>
            </div>
            <div className="space-y-5">
                {hasTitle && (
                    <Field label="Titre" count={title.length} max={limit.primary}>
                        {(id) => <input id={id} value={title} onChange={(event) => onTitleChange(event.target.value)} disabled={disabled} className="field" />}
                    </Field>
                )}
                <Field label={hasTitle ? 'Description' : 'Texte'} count={caption.length} max={hasTitle ? limit.secondary ?? 5000 : limit.primary}>
                    {(id) => <textarea id={id} rows={8} value={caption} onChange={(event) => onCaptionChange(event.target.value)} disabled={disabled} className="field resize-y leading-relaxed" />}
                </Field>
                <Field label="Hashtags" count={countHashtags(hashtags)} max={limit.maxHashtags}>
                    {(id) => <input id={id} value={hashtags} onChange={(event) => onHashtagsChange(event.target.value)} disabled={disabled} placeholder="#Megasoft #Cameroun" className="field" />}
                </Field>
            </div>
        </section>
    );
};

export default CaptionEditor;
