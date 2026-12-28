/** TikTok et LinkedIn par Zernio : une clé à coller une fois, puis un clic par réseau. */
import { useEffect, useState, type FormEvent } from 'react';
import { ExternalLink, KeyRound } from 'lucide-react';
import {
    deleteZernioKey, getZernioOverview, saveZernioKey, selectZernioProfile, type ZernioOverview,
} from '../../api/zernio';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { PasswordField } from '../ui/PasswordField';
import { useToast } from '../ui/toastContext';
import ZernioNetworkRow from './ZernioNetworkRow';

const ZERNIO_KEYS_URL = 'https://zernio.com/dashboard/api-keys';

const KeyForm = ({ onSaved, onCancel }: { onSaved: (overview: ZernioOverview) => void; onCancel?: () => void }) => {
    const [key, setKey] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleSubmit = async (event: FormEvent) => {
        event.preventDefault();
        setSaving(true);
        setError(null);
        try {
            onSaved(await saveZernioKey(key.trim()));
        } catch (failure) {
            setError(errorMessage(failure, 'La clé n’a pas pu être vérifiée.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={(event) => void handleSubmit(event)} className="max-w-lg">
            <PasswordField
                id="zernio-key"
                label="Clé API Zernio"
                value={key}
                onChange={(event) => setKey(event.target.value)}
                autoComplete="off"
                placeholder="sk_…"
            />
            {error && <Notice tone="danger" className="mt-3">{error}</Notice>}
            <div className="mt-4 flex flex-wrap gap-2">
                <Button type="submit" loading={saving} loadingText="Vérification…" disabled={key.trim().length < 8}>Vérifier et enregistrer</Button>
                {onCancel && <Button variant="outline" onClick={onCancel} disabled={saving}>Annuler</Button>}
            </div>
        </form>
    );
};

const ZernioSection = () => {
    const notify = useToast();
    const [overview, setOverview] = useState<ZernioOverview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const [editingKey, setEditingKey] = useState(false);
    const [confirmForget, setConfirmForget] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        getZernioOverview()
            .then((data) => { setOverview(data); setError(null); })
            .catch((failure) => setError(errorMessage(failure, 'L’état de Zernio n’a pas pu être lu.')));
    }, [attempt]);

    const handleSaved = (data: ZernioOverview) => {
        setOverview(data);
        setEditingKey(false);
        notify('Clé vérifiée et enregistrée.');
    };

    const update = async (task: () => Promise<ZernioOverview>, fallback: string) => {
        setBusy(true);
        try {
            setOverview(await task());
            setConfirmForget(false);
        } catch (failure) {
            notify(errorMessage(failure, fallback), 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <section className="panel" aria-labelledby="zernio-title">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-200 px-5 py-5 sm:px-6">
                <div>
                    <h2 id="zernio-title" className="text-lg font-semibold text-gray-900">TikTok et LinkedIn</h2>
                    <p className="mt-0.5 text-sm text-gray-500">La publication sur ces réseaux passe par Zernio.</p>
                </div>
                {overview?.configured && (
                    <Button size="sm" variant="ghost" onClick={() => setEditingKey(true)}>
                        <KeyRound className="h-4 w-4" aria-hidden="true" />
                        {overview.key_source === 'user' ? (overview.key_hint ? `Clé … ${overview.key_hint}` : 'Clé enregistrée') : 'Clé du serveur'}
                    </Button>
                )}
            </div>

            {error && (
                <Notice tone="danger" className="m-5" action={<Button size="sm" variant="outline" onClick={() => setAttempt(attempt + 1)}>Réessayer</Button>}>{error}</Notice>
            )}
            {!overview && !error && (
                <div className="space-y-4 p-6" role="status" aria-label="Chargement">
                    <div className="h-10 animate-pulse rounded-lg bg-gray-100" />
                    <div className="h-10 animate-pulse rounded-lg bg-gray-100" />
                </div>
            )}

            {overview && !overview.configured && (
                <ol className="space-y-8 px-5 py-6 sm:px-6">
                    <li className="flex gap-4">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-white">1</span>
                        <div>
                            <h3 className="font-semibold text-gray-900">Créez une clé dans Zernio</h3>
                            <p className="mt-1 max-w-lg text-sm leading-relaxed text-gray-500">Ouvrez vos clés API, créez-en une avec un accès complet et copiez-la.</p>
                            <a href={ZERNIO_KEYS_URL} target="_blank" rel="noreferrer" className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
                                Ouvrir Zernio <ExternalLink className="h-4 w-4" aria-hidden="true" />
                            </a>
                        </div>
                    </li>
                    <li className="flex gap-4">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-white">2</span>
                        <div className="min-w-0 flex-1">
                            <h3 className="mb-3 font-semibold text-gray-900">Collez-la ici</h3>
                            <KeyForm onSaved={handleSaved} />
                            <p className="mt-3 text-sm text-gray-500">Elle est chiffrée et n’est plus jamais affichée.</p>
                        </div>
                    </li>
                    <li className="flex gap-4 text-gray-500">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gray-200 text-sm font-semibold text-gray-600">3</span>
                        <p className="pt-0.5 text-sm">Connectez TikTok et LinkedIn en un clic chacun.</p>
                    </li>
                </ol>
            )}

            {overview?.configured && (
                <>
                    {overview.error && (
                        <Notice tone="danger" className="m-5" action={<Button size="sm" variant="outline" onClick={() => setEditingKey(true)}>Changer la clé</Button>}>{overview.error}</Notice>
                    )}
                    {overview.profiles.length > 1 && (
                        <div className="flex flex-wrap items-center gap-3 border-b border-gray-200 px-5 py-4 sm:px-6">
                            <label htmlFor="zernio-profile" className="text-sm font-medium text-gray-700">Profil Zernio des nouveaux comptes</label>
                            <select
                                id="zernio-profile"
                                className="field w-auto min-w-[12rem]"
                                disabled={busy}
                                value={overview.profile_id ?? overview.profiles.find(({ is_default: isDefault }) => isDefault)?.id ?? ''}
                                onChange={(event) => void update(() => selectZernioProfile(event.target.value), 'Le profil n’a pas pu être changé.')}
                            >
                                {overview.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
                            </select>
                        </div>
                    )}
                    <ul className="divide-y divide-gray-200">
                        <ZernioNetworkRow platform="tiktok" network={overview.networks.tiktok} onChange={setOverview} />
                        <ZernioNetworkRow platform="linkedin" network={overview.networks.linkedin} onChange={setOverview} />
                    </ul>
                </>
            )}

            {editingKey && (
                <Modal
                    title="Clé API Zernio"
                    description={overview?.key_source === 'user'
                        ? `La clé enregistrée se termine par ${overview.key_hint}. Collez-en une autre pour la remplacer.`
                        : 'L’application utilise la clé du serveur. Collez la vôtre pour publier avec votre propre compte Zernio.'}
                    onClose={() => setEditingKey(false)}
                >
                    <KeyForm onSaved={handleSaved} />
                    <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4 text-sm">
                        <a href={ZERNIO_KEYS_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline">
                            Voir mes clés Zernio <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                        {overview?.key_source === 'user' && (
                            <Button size="sm" variant="ghost" className="text-red-700" onClick={() => { setEditingKey(false); setConfirmForget(true); }}>Supprimer ma clé</Button>
                        )}
                    </div>
                </Modal>
            )}
            {confirmForget && (
                <ConfirmDialog
                    title="Supprimer votre clé Zernio ?"
                    description="TikTok et LinkedIn ne pourront plus publier avec votre compte Zernio."
                    confirmLabel="Supprimer la clé"
                    loading={busy}
                    onClose={() => setConfirmForget(false)}
                    onConfirm={() => void update(deleteZernioKey, 'La clé n’a pas pu être supprimée.')}
                />
            )}
        </section>
    );
};

export default ZernioSection;
