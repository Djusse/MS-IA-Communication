/** Consignes données à l'IA pour rédiger scripts et messages. */
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Loader2, Search, SlidersHorizontal } from 'lucide-react';
import { getPromptTemplates, resetPromptTemplate, savePromptTemplate, type PromptTemplate } from '../api/promptTemplates';
import Button from '../components/Button';
import { PROMPT_VARIABLES } from '../components/settings/promptVariables';
import { EmptyState } from '../components/ui/EmptyState';
import { ConfirmDialog } from '../components/ui/Modal';
import { Notice } from '../components/ui/Notice';
import { PageHeader } from '../components/ui/PageHeader';
import { platformLabel } from '../components/ui/PlatformIcon';
import { useToast } from '../components/ui/toastContext';
import { errorMessage } from '../utils/errors';

const CONTENT_TYPES: Record<string, string> = {
    logiciel: 'Logiciel',
    formation: 'Formation',
    branding_projet: 'Projet client',
    branding_entreprise: 'Entreprise',
    branding_equipe: 'Équipe',
    branding_dirigeant: 'Dirigeant',
    educatif: 'Éducatif',
    all: 'Tous les contenus',
};

const contentLabel = (type: string) => CONTENT_TYPES[type] ?? type;
const targetLabel = ({ platform, publication_type: type }: PromptTemplate) => (
    `${type === 'message_linkedin' ? 'Message' : 'Vidéo'} ${platform === 'all' ? 'tous réseaux' : platformLabel(platform)}`
);
const readVariables = (text: string): string[] => text.match(/\{\{[^{}]+\}\}/g) ?? [];

const TemplateEditor = ({ template, onSaved }: { template: PromptTemplate; onSaved: (template: PromptTemplate) => void }) => {
    const notify = useToast();
    const [body, setBody] = useState(template.body);
    const [saving, setSaving] = useState(false);
    const [confirmReset, setConfirmReset] = useState(false);

    // Le serveur refuse tout modèle dont les variables ont changé : on le signale avant l'envoi.
    const expected = readVariables(template.body);
    const variablesChanged = JSON.stringify(readVariables(body)) !== JSON.stringify(expected);
    const missing = expected.filter((variable) => !body.includes(variable));

    const submit = async (task: () => Promise<PromptTemplate>, success: string) => {
        setSaving(true);
        try {
            const updated = await task();
            setBody(updated.body);
            onSaved(updated);
            notify(success);
            setConfirmReset(false);
        } catch (error) {
            notify(errorMessage(error, 'Le modèle n’a pas pu être enregistré.'), 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <section className="panel p-5 sm:p-6">
            <h2 className="text-lg font-semibold text-gray-900">{contentLabel(template.content_type)}</h2>
            <p className="text-sm text-gray-500">{targetLabel(template)}</p>
            <textarea
                aria-label="Consignes"
                value={body}
                onChange={(event) => setBody(event.target.value)}
                spellCheck={false}
                className="field mt-5 h-[26rem] resize-y leading-relaxed"
            />
            {variablesChanged && (
                <Notice tone="warning" className="mt-3" title="Les mots entre accolades doivent rester identiques">
                    {missing.length ? `Il manque ${[...new Set(missing)].join(', ')}.` : 'Leur nombre ou leur ordre a changé.'}
                </Notice>
            )}
            <div className="mt-4 flex flex-wrap justify-between gap-2">
                <Button variant="ghost" onClick={() => setConfirmReset(true)} disabled={saving || template.body === template.default_body}>Revenir au modèle d’origine</Button>
                <div className="flex gap-2">
                    {body !== template.body && <Button variant="outline" onClick={() => setBody(template.body)} disabled={saving}>Annuler</Button>}
                    <Button onClick={() => void submit(() => savePromptTemplate(template.id, body), 'Modèle enregistré.')} loading={saving} disabled={body === template.body || variablesChanged}>Enregistrer</Button>
                </div>
            </div>
            {expected.length > 0 && (
                <details className="mt-6 border-t border-gray-200 pt-4">
                    <summary className="cursor-pointer text-sm font-semibold text-gray-900">Informations insérées automatiquement</summary>
                    <dl className="mt-3 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
                        {[...new Set(expected)].map((variable) => (
                            <div key={variable} className="flex flex-col">
                                <dt className="font-medium text-gray-900">{variable}</dt>
                                <dd className="text-gray-500">{PROMPT_VARIABLES[variable.slice(2, -2).trim()] ?? 'Rempli par l’application'}</dd>
                            </div>
                        ))}
                    </dl>
                </details>
            )}
            {confirmReset && (
                <ConfirmDialog
                    title="Revenir au modèle d’origine ?"
                    description="Vos modifications sur ce modèle seront effacées."
                    confirmLabel="Rétablir l’original"
                    loading={saving}
                    onConfirm={() => void submit(() => resetPromptTemplate(template.id), 'Modèle d’origine rétabli.')}
                    onClose={() => setConfirmReset(false)}
                />
            )}
        </section>
    );
};

const TemplatesPage = () => {
    const [templates, setTemplates] = useState<PromptTemplate[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [search, setSearch] = useState('');
    const [type, setType] = useState('');

    useEffect(() => {
        getPromptTemplates()
            .then((loaded) => {
                setTemplates(loaded);
                // Sur grand écran, la liste et l'éditeur sont côte à côte : on ouvre le premier modèle.
                if (window.matchMedia('(min-width: 1024px)').matches) setSelectedId(loaded[0]?.id ?? null);
            })
            .catch((failure) => setError(errorMessage(failure, 'Les modèles n’ont pas pu être chargés.')));
    }, []);

    const types = useMemo(() => [...new Set(templates?.map(({ content_type: value }) => value))], [templates]);
    const visible = useMemo(() => {
        const needle = search.trim().toLowerCase();
        return templates?.filter((template) => (
            (!type || template.content_type === type)
            && `${contentLabel(template.content_type)} ${targetLabel(template)} ${template.name}`.toLowerCase().includes(needle)
        )) ?? [];
    }, [templates, search, type]);
    const selected = templates?.find(({ id }) => id === selectedId);

    return (
        <div className="mx-auto max-w-7xl">
            <PageHeader title="Modèles de rédaction" description="Les consignes suivies par l’IA pour écrire vos scripts et messages, selon le contenu et le réseau." />
            {error && <Notice tone="danger">{error}</Notice>}
            {!templates && !error && <p className="flex items-center justify-center gap-2 py-24 text-sm text-gray-500" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Chargement des modèles</p>}
            {templates && (
                <div className="grid items-start gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
                    <div className={`panel ${selected ? 'hidden lg:block' : ''}`}>
                        <div className="space-y-2 border-b border-gray-200 p-3">
                            <label className="relative block">
                                <span className="sr-only">Rechercher un modèle</span>
                                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
                                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Rechercher" className="field pl-9" />
                            </label>
                            <select aria-label="Type de contenu" value={type} onChange={(event) => setType(event.target.value)} className="field">
                                <option value="">Tous les contenus</option>
                                {types.map((value) => <option key={value} value={value}>{contentLabel(value)}</option>)}
                            </select>
                        </div>
                        <ul className="max-h-[65vh] overflow-y-auto p-2">
                            {visible.map((template) => (
                                <li key={template.id}>
                                    <button type="button" aria-current={template.id === selectedId} onClick={() => setSelectedId(template.id)} className={`w-full rounded-lg px-3 py-2.5 text-left ${template.id === selectedId ? 'bg-brand-50' : 'hover:bg-gray-100'}`}>
                                        <span className="block text-sm font-medium text-gray-900">{contentLabel(template.content_type)}</span>
                                        <span className="block text-sm text-gray-500">{targetLabel(template)}{template.body !== template.default_body && ', modifié'}</span>
                                    </button>
                                </li>
                            ))}
                            {!visible.length && <li className="px-3 py-8 text-center text-sm text-gray-500">Aucun modèle trouvé.</li>}
                        </ul>
                    </div>
                    {selected ? (
                        <div>
                            <Button variant="ghost" size="sm" className="mb-3 lg:hidden" onClick={() => setSelectedId(null)}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Tous les modèles</Button>
                            <TemplateEditor key={selected.id} template={selected} onSaved={(updated) => setTemplates((list) => list?.map((item) => (item.id === updated.id ? updated : item)) ?? null)} />
                        </div>
                    ) : (
                        <div className="panel hidden lg:block"><EmptyState icon={SlidersHorizontal} title="Choisissez un modèle" description="Vous pourrez adapter ses consignes à votre façon de parler." /></div>
                    )}
                </div>
            )}
        </div>
    );
};

export default TemplatesPage;
