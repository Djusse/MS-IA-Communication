/** Étape 2 : relire les informations extraites des sources, puis lancer la rédaction. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2, RefreshCw } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import {
    extractProjectTerms, generateProjectScript, getProject, launchLinkedInMessage, saveProjectTerms,
} from '../api/projects';
import { getPipelineStatus } from '../api/pipeline';
import { getExistingScriptVersion } from '../api/scripts';
import Button from '../components/Button';
import { isFinal } from '../components/pipeline/rowStatus';
import ProjectStepLayout from '../components/project/ProjectStepLayout';
import { getVideoFormatForPlatform } from '../components/project/VideoPreview/platform';
import { useToast } from '../components/ui/toastContext';
import { useProjectState } from '../hooks/useProjectState';
import { errorMessage } from '../utils/errors';
import { normalizeCategory } from '../utils/projectOptions';

interface TermField {
    key: string;
    label: string;
    placeholder: string;
    value: string;
    required: boolean;
}

/** Champs indispensables par type d'offre (mêmes grilles que l'extraction côté serveur). */
const REQUIRED_KEYS: Record<string, string[]> = {
    LOGICIEL: ['nom_produit', 'probleme', 'solution', 'benefice', 'cta'],
    FORMATION: ['nom_formation', 'cible', 'promesse', 'cta'],
    SERVICE: ['nom_service', 'expertise', 'resultat_client', 'cta'],
    PRODUIT: ['nom_produit', 'probleme_resolu', 'caracteristique_cle', 'cta'],
};

const LABELS: Record<string, string> = {
    nom_formation: 'Nom du programme',
    nom_service: 'Nom du service',
    nom_produit: 'Nom du produit',
    cible: 'Public visé',
    expertise: 'Domaine d’expertise',
    probleme: 'Problème résolu',
    probleme_resolu: 'Problème résolu',
    promesse: 'Promesse',
    solution: 'Solution proposée',
    solution_proposee: 'Solution proposée',
    duree_formation: 'Durée et format',
    methodologie: 'Méthodologie',
    benefice: 'Bénéfice principal',
    benefice_principal: 'Bénéfice principal',
    caracteristique_cle: 'Caractéristique clé',
    cta: 'Appel à l’action',
    appel_action: 'Appel à l’action',
    ton: 'Ton souhaité',
    hashtags: 'Hashtags suggérés',
    preuve: 'Preuve chiffrée',
    differentiant: 'Argument différenciant',
    resultat_client: 'Résultat obtenu',
    temoignage: 'Témoignage ou cas client',
    formateur: 'Formateur',
    prerequis: 'Prérequis',
    offre_speciale: 'Offre spéciale',
};

const labelFor = (key: string): string => {
    const text = key.replace(/_/g, ' ');
    return LABELS[key] ?? text.charAt(0).toUpperCase() + text.slice(1);
};

const parseTerms = (raw: unknown): Record<string, string> => {
    if (!raw) return {};
    if (typeof raw !== 'string') return raw as Record<string, string>;
    try {
        return JSON.parse(raw) as Record<string, string>;
    } catch {
        return {};
    }
};

/** Attend la fin de la rédaction, qui se fait sur le serveur. */
const waitForMessage = async (batchId: string): Promise<void> => {
    for (let attempt = 0; attempt < 90; attempt += 1) {
        const [row] = await getPipelineStatus(batchId);
        if (row?.status === 'FAILED') throw new Error(row.error_message || 'La rédaction du message a échoué.');
        if (row && isFinal(row.status)) return;
        await new Promise((resolve) => { window.setTimeout(resolve, 1500); });
    }
    throw new Error('La rédaction prend plus de temps que prévu. Le message apparaîtra dans le suivi des médias.');
};

const ProjectTermsValidation = () => {
    const { projectId = '' } = useParams<{ projectId: string }>();
    const navigate = useNavigate();
    const notify = useToast();
    const { state } = useProjectState(projectId);
    const isMessage = state.publicationType === 'message_linkedin';

    const [fields, setFields] = useState<TermField[]>([]);
    const [category, setCategory] = useState('LOGICIEL');
    const [extracting, setExtracting] = useState(true);
    const [extractionFailed, setExtractionFailed] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [showErrors, setShowErrors] = useState(false);
    const [messageLength, setMessageLength] = useState<'court' | 'développé'>('court');
    const [messageTone, setMessageTone] = useState('Pro');
    const started = useRef(false);

    const extract = useCallback(async (targetCategory: string, platform: string, projectName: string) => {
        setExtracting(true);
        setExtractionFailed(false);
        try {
            const result = await extractProjectTerms(projectId, { category: targetCategory, platform: platform.toUpperCase() });
            type RawField = Omit<TermField, 'required'>;
            const withFlag = (items: RawField[] | undefined, required: boolean): TermField[] =>
                (items ?? []).map((item) => ({ ...item, value: item.value ?? '', required }));
            const extracted = [...withFlag(result.mandatory, true), ...withFlag(result.optional, false)];
            setFields(extracted);
            // Sans fournisseur d'IA disponible, le serveur répond avec des champs vides.
            if (!extracted.some(({ value }) => value.trim())) {
                setExtractionFailed(true);
                return;
            }
            await saveProjectTerms(projectId, {
                category: targetCategory,
                terms: Object.fromEntries(extracted.map(({ key, value }) => [key, value])),
            }).catch((error) => console.warn('Enregistrement automatique des termes impossible', error));
        } catch (error) {
            console.error('Extraction des termes impossible', error);
            setExtractionFailed(true);
            setFields(REQUIRED_KEYS[targetCategory].map((key) => ({
                key, label: labelFor(key), placeholder: '', value: key.startsWith('nom_') ? projectName : '', required: true,
            })));
        } finally {
            setExtracting(false);
        }
    }, [projectId]);

    useEffect(() => {
        if (!projectId || started.current) return;
        started.current = true;
        getProject(projectId)
            .then(async (project) => {
                const params = project.generation_params;
                const projectCategory = normalizeCategory(params?.category);
                setCategory(projectCategory);
                const saved = Object.entries(parseTerms(params?.extracted_terms));
                if (saved.length === 0) {
                    await extract(projectCategory, project.platforms?.[0] ?? 'TIKTOK', project.name);
                    return;
                }
                setFields(saved.map(([key, value]) => ({
                    key, label: labelFor(key), placeholder: '', value: String(value ?? ''), required: REQUIRED_KEYS[projectCategory].includes(key),
                })));
                setExtracting(false);
            })
            .catch((error) => {
                started.current = false;
                setExtracting(false);
                notify(errorMessage(error, 'Le projet n’a pas pu être chargé.'), 'error');
            });
    }, [projectId, extract, notify]);

    const outdated = !extracting && fields.length > 0
        && !REQUIRED_KEYS[category].every((key) => fields.some((field) => field.key === key));
    const missing = fields.filter(({ required, value }) => required && !value.trim());

    const handleSubmit = async () => {
        if (missing.length > 0) {
            setShowErrors(true);
            document.getElementById(`term-${missing[0].key}`)?.focus();
            return;
        }
        setSubmitting(true);
        const terms = Object.fromEntries(fields.map(({ key, value }) => [key, value]));
        try {
            await saveProjectTerms(projectId, { category, terms });
            if (isMessage) {
                const { batch_id: batchId } = await launchLinkedInMessage(projectId, {
                    longueur_message: messageLength,
                    ton_souhaite: messageTone,
                    date_publication: new Date().toISOString(),
                    terms,
                    // Le bouton demande une rédaction : les termes ont pu changer depuis la précédente.
                    force: true,
                });
                await waitForMessage(batchId);
                navigate(`/projects/${projectId}/publication`);
                return;
            }
            // Une rédaction existante est reprise, jamais refaite sans demande explicite.
            const existing = await getExistingScriptVersion(projectId);
            const scriptId = existing?.id ?? (await generateProjectScript(projectId, {
                platforms: state.platforms,
                format: getVideoFormatForPlatform(state.platforms[0]),
                style: 'dynamic',
                objective: 'product_presentation',
                category,
            }))?.script_id;
            navigate(`/projects/${projectId}/script${scriptId ? `?versionId=${encodeURIComponent(scriptId)}` : ''}`);
        } catch (error) {
            notify(errorMessage(error, isMessage ? 'Le message n’a pas pu être lancé.' : 'Le script n’a pas pu être généré.'), 'error');
        } finally {
            setSubmitting(false);
        }
    };

    const renderField = (field: TermField) => {
        const invalid = showErrors && field.required && !field.value.trim();
        return (
            <div key={field.key}>
                <label htmlFor={`term-${field.key}`} className="field-label">{field.label}</label>
                <textarea
                    id={`term-${field.key}`}
                    rows={2}
                    value={field.value}
                    placeholder={field.placeholder}
                    aria-invalid={invalid || undefined}
                    onChange={(event) => setFields((current) => current.map((item) => (
                        item.key === field.key ? { ...item, value: event.target.value } : item
                    )))}
                    className={`field resize-y ${invalid ? 'border-red-500' : ''}`}
                />
                {invalid && <p className="mt-1 text-sm text-red-700">Cette information est nécessaire.</p>}
            </div>
        );
    };

    const submitLabel = isMessage
        ? (state.hasScript ? 'Réécrire le message' : 'Rédiger le message')
        : state.hasScript ? 'Continuer vers le script' : 'Rédiger le script';
    const optional = fields.filter(({ required }) => !required);

    return (
        <ProjectStepLayout
            state={state}
            current="terms"
            description="Voici ce que l’IA a compris de vos sources. Corrigez ce qui ne va pas : la rédaction s’appuie dessus."
            actionHint={submitting && (isMessage || !state.hasScript) ? 'La rédaction prend en général moins d’une minute.' : undefined}
            action={(
                <Button
                    onClick={() => void handleSubmit()}
                    disabled={extracting || fields.length === 0}
                    loading={submitting}
                    loadingText={state.hasScript && !isMessage ? 'Ouverture…' : 'Rédaction en cours…'}
                >
                    {submitLabel} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
            )}
        >
            {extracting ? (
                <div className="panel flex flex-col items-center px-6 py-16 text-center" role="status">
                    <Loader2 className="mb-4 h-7 w-7 animate-spin text-brand-600" />
                    <p className="font-semibold text-gray-900">Lecture de vos sources</p>
                    <p className="mt-1 text-sm text-gray-500">L’IA en tire le problème, la solution et les arguments à mettre en avant.</p>
                </div>
            ) : (
                <div className="space-y-6">
                    {extractionFailed && (
                        <p role="alert" className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
                            L’extraction automatique n’a pas abouti. Remplissez les champs à la main ou relancez l’extraction.
                        </p>
                    )}
                    {outdated && (
                        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
                            Ces termes ont été extraits pour un autre type d’offre. Relancez l’extraction pour obtenir les bons champs.
                        </p>
                    )}
                    {isMessage && (
                        <section className="panel p-5">
                            <h2 className="mb-4 font-semibold text-gray-900">Votre message</h2>
                            <div className="grid gap-5 md:grid-cols-2">
                                <div>
                                    <label htmlFor="message-length" className="field-label">Longueur</label>
                                    <select id="message-length" value={messageLength} onChange={(event) => setMessageLength(event.target.value as 'court' | 'développé')} className="field">
                                        <option value="court">Court</option>
                                        <option value="développé">Développé</option>
                                    </select>
                                </div>
                                <div>
                                    <label htmlFor="message-tone" className="field-label">Ton</label>
                                    <select id="message-tone" value={messageTone} onChange={(event) => setMessageTone(event.target.value)} className="field">
                                        <option value="Pro">Professionnel</option>
                                        <option value="Dynamique">Dynamique</option>
                                        <option value="Rassurant">Rassurant</option>
                                        <option value="Inspirant">Inspirant</option>
                                    </select>
                                </div>
                            </div>
                        </section>
                    )}
                    <section className="panel p-5">
                        <div className="mb-4 flex items-center justify-between gap-4">
                            <h2 className="font-semibold text-gray-900">L’essentiel</h2>
                            <Button
                                variant="ghost"
                                size="sm"
                                disabled={submitting}
                                onClick={() => void extract(category, state.platforms[0] ?? 'TIKTOK', state.projectName)}
                            >
                                <RefreshCw className="h-4 w-4" aria-hidden="true" /> Relancer l’extraction
                            </Button>
                        </div>
                        <div className="grid gap-5 md:grid-cols-2">{fields.filter(({ required }) => required).map(renderField)}</div>
                    </section>
                    {optional.length > 0 && (
                        <section className="panel p-5">
                            <h2 className="font-semibold text-gray-900">Pour enrichir</h2>
                            <p className="mb-4 mt-0.5 text-sm text-gray-500">Facultatif. Un champ vide est simplement ignoré.</p>
                            <div className="grid gap-5 md:grid-cols-2">{optional.map(renderField)}</div>
                        </section>
                    )}
                </div>
            )}
        </ProjectStepLayout>
    );
};

export default ProjectTermsValidation;
