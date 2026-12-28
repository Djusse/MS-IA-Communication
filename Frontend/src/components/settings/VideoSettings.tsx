/** Qualité des vidéos et mode de publication, enregistrés dès qu'on les choisit. */
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
    getVideoSettings, updateVideoSettings, VIDEO_QUALITY_PRESETS,
    type PublicationMode, type VideoSettingsData,
} from '../../api/videoSettings';
import { errorMessage } from '../../utils/errors';
import { ConfirmDialog } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { useToast } from '../ui/toastContext';
import { SettingsSection } from './SettingsSection';

interface Choice<T extends string> {
    value: T;
    label: string;
    detail: string;
    aside?: string;
}

interface ChoiceListProps<T extends string> {
    name: string;
    label: string;
    choices: Choice<T>[];
    value: T;
    disabled: boolean;
    onChange: (value: T) => void;
}

const ChoiceList = <T extends string>({ name, label, choices, value, disabled, onChange }: ChoiceListProps<T>) => (
    <div role="radiogroup" aria-label={label} className="divide-y divide-gray-200 rounded-lg border border-gray-200">
        {choices.map((choice) => (
            <label key={choice.value} className={`flex cursor-pointer items-start gap-3 px-4 py-3.5 ${choice.value === value ? 'bg-brand-50' : 'hover:bg-gray-50'}`}>
                <input type="radio" name={name} className="mt-1 h-4 w-4 accent-brand-600" checked={choice.value === value} disabled={disabled} onChange={() => onChange(choice.value)} />
                <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-gray-900">{choice.label}</span>
                    <span className="block text-sm text-gray-600">{choice.detail}</span>
                </span>
                {choice.aside && <span className="shrink-0 text-sm tabular-nums text-gray-500">{choice.aside}</span>}
            </label>
        ))}
    </div>
);

const MODES: Choice<PublicationMode>[] = [
    { value: 'SIMULATION', label: 'Désactivé', detail: 'Vos vidéos et messages sont fabriqués et conservés, mais rien ne part vers vos réseaux, même ce qui était déjà programmé.' },
    { value: 'REAL_ALLOWED', label: 'Activé', detail: 'Les contenus importés d’Excel ou de Google Sheets partent à leur date. Dans un projet, vous confirmez chaque envoi.' },
];

export const VideoSettings = ({ show }: { show: 'quality' | 'publication' }) => {
    const notify = useToast();
    const [settings, setSettings] = useState<VideoSettingsData | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [confirmReal, setConfirmReal] = useState(false);

    useEffect(() => {
        getVideoSettings()
            .then(setSettings)
            .catch((failure) => setError(errorMessage(failure, 'Ces paramètres n’ont pas pu être chargés.')));
    }, []);

    const save = async (next: VideoSettingsData, message: string) => {
        setSaving(true);
        try {
            setSettings(await updateVideoSettings(next.quality, next.publication_mode));
            notify(message);
            setConfirmReal(false);
        } catch (failure) {
            notify(errorMessage(failure, 'Le réglage n’a pas pu être enregistré.'), 'error');
        } finally {
            setSaving(false);
        }
    };

    if (error) return <Notice tone="danger">{error}</Notice>;
    if (!settings) return <p role="status" className="flex items-center gap-2 py-12 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Chargement</p>;

    if (show === 'quality') {
        return (
            <SettingsSection title="Qualité des nouvelles vidéos" description="Le logo, les textes et les sous-titres gardent la même place et la même taille à l’écran, quelle que soit la qualité. Seules la netteté et la durée de création changent.">
                <ChoiceList
                    name="quality"
                    label="Qualité vidéo"
                    choices={VIDEO_QUALITY_PRESETS}
                    value={settings.quality}
                    disabled={saving}
                    onChange={(quality) => void save({ ...settings, quality }, quality === 'test'
                        ? 'Qualité Test enregistrée. Les publications seront simulées.'
                        : 'Qualité enregistrée.')}
                />
                {settings.quality === 'test' && (
                    <Notice tone="warning" className="mt-4" title="Vos publications seront simulées">
                        Les réseaux refusent les vidéos de cette qualité. Celles que vous fabriquez en Test ne partiront jamais, même si l’envoi est activé. Pour publier, choisissez une autre qualité avant de fabriquer la vidéo.
                    </Notice>
                )}
            </SettingsSection>
        );
    }

    return (
        <SettingsSection title="Envoi sur les réseaux" description="Ce réglage est vérifié au moment de chaque envoi, dans tous vos projets.">
            <ChoiceList
                name="publication-mode"
                label="Envoi sur les réseaux"
                choices={MODES}
                value={settings.publication_mode}
                disabled={saving}
                onChange={(mode) => (mode === 'REAL_ALLOWED'
                    ? setConfirmReal(true)
                    : void save({ ...settings, publication_mode: mode }, 'Envoi désactivé. Vos vidéos restent dans l’application.'))}
            />
            {confirmReal && (
                <ConfirmDialog
                    title="Activer l’envoi sur les réseaux ?"
                    description="Vos prochaines publications seront visibles sur vos réseaux. Celles que vous programmez partiront automatiquement à l’heure prévue."
                    confirmLabel="Activer"
                    danger={false}
                    loading={saving}
                    onConfirm={() => void save({ ...settings, publication_mode: 'REAL_ALLOWED' }, 'Envoi activé.')}
                    onClose={() => setConfirmReal(false)}
                />
            )}
        </SettingsSection>
    );
};
