/** Clés des services utilisés par l'application : IA, réseaux en connexion directe, stockage. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { configureService, getExternalServices, type ServiceConfig } from '../../api/services';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import { Modal } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { PasswordField } from '../ui/PasswordField';
import { StatusPill } from '../ui/StatusPill';
import { useToast } from '../ui/toastContext';
import ReturnAddress from '../social/ReturnAddress';
import { SettingsSection } from './SettingsSection';

const AI_SERVICES: Record<string, { purpose: string; keyUrl: string }> = {
    gemini: { purpose: 'Rédige les scripts et les messages', keyUrl: 'https://aistudio.google.com/apikey' },
    groq: { purpose: 'Prend le relais si Gemini est indisponible', keyUrl: 'https://console.groq.com/keys' },
};
const NETWORKS = ['youtube', 'linkedin', 'tiktok', 'facebook'];

const ServiceDialog = ({ service, onSaved, onClose }: { service: ServiceConfig; onSaved: () => void; onClose: () => void }) => {
    const notify = useToast();
    const ai = AI_SERVICES[service.id];
    const [apiKey, setApiKey] = useState('');
    const [clientId, setClientId] = useState(service.client_id ?? '');
    const [secret, setSecret] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const ready = ai ? apiKey.trim() : clientId.trim() && (secret.trim() || service.client_secret_present);

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        if (service.id === 'youtube' && !clientId.trim().endsWith('.apps.googleusercontent.com')) {
            setError('L’identifiant client YouTube se termine par « .apps.googleusercontent.com ».');
            return;
        }
        setSaving(true);
        setError(null);
        try {
            const result = await configureService(service.id, ai
                ? { api_key: apiKey.trim() }
                : { client_id: clientId.trim(), ...(secret.trim() ? { client_secret: secret.trim() } : {}) });
            if (result.persisted) notify(`${service.name} est configuré.`);
            else notify(`${service.name} fonctionne, mais la clé sera perdue au prochain redémarrage : le fichier .env n’a pas pu être modifié.`, 'error');
            onSaved();
        } catch (failure) {
            setError(errorMessage(failure, 'La configuration n’a pas pu être enregistrée.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            title={`Configurer ${service.name}`}
            onClose={onClose}
            locked={saving}
            footer={(
                <>
                    <Button variant="outline" onClick={onClose} disabled={saving}>Annuler</Button>
                    <Button type="submit" form="service-form" loading={saving} disabled={!ready}>Enregistrer</Button>
                </>
            )}
        >
            <form id="service-form" onSubmit={submit} className="space-y-4">
                {ai ? (
                    <PasswordField
                        label="Clé API"
                        autoComplete="off"
                        value={apiKey}
                        onChange={(event) => setApiKey(event.target.value)}
                        placeholder={service.api_key_present ? 'Coller une nouvelle clé pour la remplacer' : 'Coller la clé'}
                        hint={<p className="mt-2 text-sm text-gray-500"><a href={ai.keyUrl} target="_blank" rel="noreferrer" className="font-medium text-brand-700 underline">Obtenir une clé gratuite</a></p>}
                    />
                ) : (
                    <>
                        <div>
                            <label htmlFor="service-client" className="field-label">Identifiant client</label>
                            <input id="service-client" className="field" autoComplete="off" value={clientId} onChange={(event) => setClientId(event.target.value)} />
                        </div>
                        <PasswordField
                            label="Code secret"
                            autoComplete="off"
                            value={secret}
                            onChange={(event) => setSecret(event.target.value)}
                            placeholder={service.client_secret_present ? 'Déjà enregistré, laisser vide pour le garder' : ''}
                        />
                    </>
                )}
                {service.additional_config?.redirect_uri && <ReturnAddress network={service.id} address={service.additional_config.redirect_uri} />}
                {error && <Notice tone="danger">{error}</Notice>}
            </form>
        </Modal>
    );
};

const ServiceRow = ({ service, detail, readyLabel = 'Configuré', onConfigure }: { service: ServiceConfig; detail?: string; readyLabel?: string; onConfigure?: () => void }) => (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5">
        <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-gray-900">{service.name}</p>
            {detail && <p className="truncate text-sm text-gray-500">{detail}</p>}
        </div>
        <StatusPill tone={service.configured ? 'success' : 'neutral'}>{service.configured ? readyLabel : 'À configurer'}</StatusPill>
        {onConfigure && <Button size="sm" variant="outline" onClick={onConfigure} aria-label={`${service.configured ? 'Modifier' : 'Configurer'} ${service.name}`}>{service.configured ? 'Modifier' : 'Configurer'}</Button>}
    </li>
);

export const ServicesSettings = () => {
    const [services, setServices] = useState<ServiceConfig[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<ServiceConfig | null>(null);

    const load = useCallback(() => getExternalServices()
        .then(setServices)
        .catch((failure) => setError(errorMessage(failure, 'Les services n’ont pas pu être chargés.'))), []);

    useEffect(() => { void load(); }, [load]);

    if (error) return <Notice tone="danger">{error}</Notice>;
    if (!services) return <p role="status" className="flex items-center gap-2 py-12 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Chargement</p>;

    const pick = (ids: string[]) => services.filter(({ id }) => ids.includes(id));
    const list = 'divide-y divide-gray-200 rounded-lg border border-gray-200';

    return (
        <>
            <SettingsSection title="Intelligence artificielle" description="Au moins une clé est nécessaire pour rédiger les scripts.">
                <ul className={list}>
                    {pick(Object.keys(AI_SERVICES)).map((service) => <ServiceRow key={service.id} service={service} detail={AI_SERVICES[service.id].purpose} onConfigure={() => setEditing(service)} />)}
                </ul>
            </SettingsSection>
            <SettingsSection
                title="Connexion directe aux réseaux"
                description={<>Facultatif et réservé aux personnes qui ont créé leur propre application chez chaque réseau. Avec <Link to="/social" className="font-medium text-brand-700 underline">Zernio</Link>, une seule clé suffit pour TikTok et LinkedIn.</>}
            >
                <ul className={list}>
                    {pick(NETWORKS).map((service) => (
                        // Des clés enregistrées ne disent pas que le compte est relié : cela se voit dans « Réseaux sociaux ».
                        <ServiceRow
                            key={service.id}
                            service={service}
                            readyLabel="Clés enregistrées"
                            detail={service.configured ? 'Reliez ensuite votre compte dans « Réseaux sociaux ».' : undefined}
                            onConfigure={() => setEditing(service)}
                        />
                    ))}
                </ul>
            </SettingsSection>
            <SettingsSection title="Stockage des fichiers" description="Ce réglage se fait dans le fichier .env du serveur.">
                <ul className={list}>
                    {pick(['minio']).map((service) => <ServiceRow key={service.id} service={service} detail={service.additional_config?.bucket ? `Espace « ${service.additional_config.bucket} »` : undefined} />)}
                </ul>
            </SettingsSection>
            {editing && <ServiceDialog service={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
        </>
    );
};
