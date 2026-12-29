/** Identité visuelle des vidéos, avec un aperçu produit par le moteur vidéo. */
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
    deleteBrandingBackground, deleteBrandingLogoById, getBranding, setDefaultBackground, setDefaultLogo,
    updateBranding, uploadBrandingBackground, uploadBrandingLogo, type BackgroundFormat, type BrandingData,
} from '../api/branding';
import Button from '../components/Button';
import BackgroundSettings from '../components/branding/BackgroundSettings';
import BrandingPreview from '../components/branding/BrandingPreview';
import LogoGallery from '../components/branding/LogoGallery';
import { SettingsSection } from '../components/settings/SettingsSection';
import { ConfirmDialog } from '../components/ui/Modal';
import { Notice } from '../components/ui/Notice';
import { PageHeader } from '../components/ui/PageHeader';
import { useToast } from '../components/ui/toastContext';
import { errorMessage } from '../utils/errors';

const FONTS = ['Roboto', 'Open Sans', 'Montserrat', 'Oswald', 'Lato', 'Poppins'];

/** Champs enregistrés par le bouton ; logos et fonds le sont dès qu'on les choisit. */
const TEXT_FIELDS = [
    { key: 'company_name', label: 'Nom de l’entreprise' },
    { key: 'tagline', label: 'Slogan' },
    { key: 'website', label: 'Site web' },
    { key: 'email', label: 'Adresse e-mail' },
    { key: 'phone', label: 'Téléphone' },
    { key: 'secondary_phone', label: 'Deuxième téléphone' },
    { key: 'address', label: 'Adresse' },
] as const;
const STYLE_KEYS = ['text_color', 'background_color', 'font_family'] as const;
const DRAFT_KEYS = [...TEXT_FIELDS.map(({ key }) => key), ...STYLE_KEYS];
type Draft = Record<(typeof DRAFT_KEYS)[number], string>;

const toDraft = (branding: BrandingData): Draft => (
    Object.fromEntries(DRAFT_KEYS.map((key) => [key, branding[key] ?? ''])) as Draft
);

const ColorField = ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => (
    <label className="block">
        <span className="field-label">{label}</span>
        <span className="field flex items-center gap-3 py-1.5">
            <input type="color" value={value || '#000000'} onChange={(event) => onChange(event.target.value)} className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0" />
            <span className="uppercase tabular-nums text-gray-600">{value}</span>
        </span>
    </label>
);

interface Removal { name: string; run: () => Promise<BrandingData> }

const BrandingPage = () => {
    const notify = useToast();
    const [branding, setBranding] = useState<BrandingData | null>(null);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [previewFormat, setPreviewFormat] = useState<BackgroundFormat>('portrait');
    const [removal, setRemoval] = useState<Removal | null>(null);

    useEffect(() => {
        getBranding()
            .then((loaded) => {
                setBranding(loaded);
                setDraft(toDraft(loaded));
            })
            .catch((failure) => setError(errorMessage(failure, 'L’identité visuelle n’a pas pu être chargée.')));
    }, []);

    const changed = Boolean(branding && draft && DRAFT_KEYS.some((key) => draft[key] !== (branding[key] ?? '')));

    useEffect(() => {
        if (!changed) return undefined;
        const warn = (event: BeforeUnloadEvent) => event.preventDefault();
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [changed]);

    const run = async (task: () => Promise<BrandingData>, success: string): Promise<BrandingData | null> => {
        setBusy(true);
        try {
            const updated = await task();
            setBranding(updated);
            setRemoval(null);
            notify(success);
            return updated;
        } catch (failure) {
            notify(errorMessage(failure, 'La modification n’a pas pu être enregistrée.'), 'error');
            return null;
        } finally {
            setBusy(false);
        }
    };

    if (error) return <div className="mx-auto max-w-7xl"><PageHeader title="Identité visuelle" /><Notice tone="danger">{error}</Notice></div>;
    if (!branding || !draft) return <p role="status" className="flex items-center justify-center gap-2 py-32 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Chargement</p>;

    const set = (key: keyof Draft) => (value: string) => setDraft({ ...draft, [key]: value });
    const selections = branding.default_backgrounds ?? { portrait: null, square: null, landscape: null };
    const save = async () => {
        const updated = await run(() => updateBranding(draft), 'Identité visuelle enregistrée.');
        if (updated) setDraft(toDraft(updated));
    };

    return (
        <div className="mx-auto max-w-7xl">
            <PageHeader title="Identité visuelle" description="Votre logo, vos couleurs et vos coordonnées, repris dans toutes les nouvelles vidéos." />
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <div className="space-y-6">
                    <SettingsSection title="Logo" description="Un PNG à fond transparent donne le meilleur résultat.">
                        <LogoGallery
                            logos={branding.logos ?? []}
                            activeId={branding.default_logo_id ?? null}
                            backdrop={draft.background_color}
                            busy={busy}
                            onUpload={(file) => void run(() => uploadBrandingLogo(file), 'Logo ajouté.')}
                            onSelect={(id) => void run(() => setDefaultLogo(id), 'Logo choisi pour les prochaines vidéos.')}
                            onDelete={(logo) => setRemoval({ name: logo.name || 'ce logo', run: () => deleteBrandingLogoById(logo.id) })}
                        />
                    </SettingsSection>
                    <SettingsSection title="Fond de la vidéo" description="Choisissez un format, puis l’image ou la couleur affichée derrière le texte.">
                        <BackgroundSettings
                            backgrounds={branding.backgrounds ?? []}
                            selections={selections}
                            color={draft.background_color}
                            // Le format réglé est aussi celui de l'aperçu : chaque changement se voit.
                            format={previewFormat}
                            onFormatChange={setPreviewFormat}
                            busy={busy}
                            onUpload={(file) => void run(() => uploadBrandingBackground(file), 'Fond ajouté. Cliquez dessus pour l’utiliser.')}
                            onSelect={(id) => void run(() => setDefaultBackground(previewFormat, id), 'Fond modifié.')}
                            onSelectAll={(id) => void run(async () => {
                                await setDefaultBackground('portrait', id);
                                await setDefaultBackground('square', id);
                                return setDefaultBackground('landscape', id);
                            }, 'Fond modifié pour les trois formats.')}
                            onDelete={(background) => setRemoval({ name: background.name || 'ce fond', run: () => deleteBrandingBackground(background.id) })}
                        />
                    </SettingsSection>
                    <SettingsSection title="Couleurs et police">
                        <div className="grid gap-4 sm:grid-cols-3">
                            <ColorField label="Texte" value={draft.text_color} onChange={set('text_color')} />
                            <ColorField label="Fond uni" value={draft.background_color} onChange={set('background_color')} />
                            <div>
                                <label htmlFor="branding-font" className="field-label">Police</label>
                                <select id="branding-font" className="field" value={draft.font_family} onChange={(event) => set('font_family')(event.target.value)}>
                                    {FONTS.map((font) => <option key={font}>{font}</option>)}
                                </select>
                            </div>
                        </div>
                        {selections[previewFormat] && <p className="mt-3 text-sm text-gray-500">Le fond uni n’apparaît que si le fond du format est réglé sur « Couleur unie ». Le format affiché à droite utilise une image.</p>}
                    </SettingsSection>
                    <SettingsSection title="Coordonnées" description="Laissez un champ vide pour ne pas l’afficher dans vos vidéos.">
                        <div className="grid gap-4 sm:grid-cols-2">
                            {TEXT_FIELDS.map(({ key, label }) => (
                                <div key={key}>
                                    <label htmlFor={`branding-${key}`} className="field-label">{label}</label>
                                    <input id={`branding-${key}`} className="field" value={draft[key]} required={key === 'company_name'} onChange={(event) => set(key)(event.target.value)} />
                                </div>
                            ))}
                        </div>
                    </SettingsSection>
                </div>
                <div className="space-y-4 lg:sticky lg:top-6">
                    <BrandingPreview format={previewFormat} onFormatChange={setPreviewFormat} draft={draft} assetsKey={`${branding.default_logo_id}|${JSON.stringify(selections)}`} />
                    <Button fullWidth onClick={() => void save()} loading={busy && changed} disabled={!changed || !draft.company_name.trim()}>
                        {changed ? 'Enregistrer les modifications' : 'Tout est enregistré'}
                    </Button>
                </div>
            </div>
            {removal && (
                <ConfirmDialog
                    title={`Supprimer « ${removal.name} » ?`}
                    description="Les vidéos déjà fabriquées ne changent pas."
                    confirmLabel="Supprimer"
                    loading={busy}
                    onConfirm={() => void run(removal.run, 'Image supprimée.')}
                    onClose={() => setRemoval(null)}
                />
            )}
        </div>
    );
};

export default BrandingPage;
