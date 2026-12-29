/** Traitement automatique des nouvelles lignes d'une feuille Google. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { googleSheetsApi, type AutoPublicationMode, type AutoPublishConfig } from '../../api/googleSheetsApi';
import { getVideoSettings } from '../../api/videoSettings';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import { ConfirmDialog } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { StatusPill } from '../ui/StatusPill';
import { TestQualityNotice } from '../ui/TestQualityNotice';
import { useToast } from '../ui/toastContext';

const AutoPublishPanel = ({ spreadsheetId, rangeName }: { spreadsheetId: string; rangeName: string }) => {
    const notify = useToast();
    const [config, setConfig] = useState<AutoPublishConfig | null>(null);
    const [mode, setMode] = useState<AutoPublicationMode>('SIMULATION');
    const [saving, setSaving] = useState(false);
    const [confirmReal, setConfirmReal] = useState(false);
    const [sendingOff, setSendingOff] = useState(false);
    const isActive = Boolean(config?.is_active);

    useEffect(() => {
        let cancelled = false;
        googleSheetsApi.getAutoPublishConfig(spreadsheetId)
            .then((loaded) => {
                if (cancelled || !loaded) return;
                setConfig(loaded);
                setMode(loaded.publication_mode || 'SIMULATION');
            })
            .catch(() => { /* Aucune automatisation enregistrée pour cette feuille. */ });
        getVideoSettings()
            .then(({ publication_mode: value }) => { if (!cancelled) setSendingOff(value !== 'REAL_ALLOWED'); })
            .catch(() => { /* Le serveur vérifie de toute façon ce réglage avant chaque envoi. */ });
        return () => { cancelled = true; };
    }, [spreadsheetId]);

    const save = async (active: boolean, realConfirmed = false) => {
        setSaving(true);
        try {
            setConfig(await googleSheetsApi.setAutoPublishConfig(spreadsheetId, rangeName, active, mode, realConfirmed));
            notify(active ? 'Automatisation activée.' : 'Automatisation arrêtée.');
        } catch (error) {
            notify(errorMessage(error, 'Le réglage n’a pas pu être enregistré.'), 'error');
        } finally {
            setSaving(false);
            setConfirmReal(false);
        }
    };

    const handleActivate = () => {
        if (mode === 'REAL_ALLOWED') setConfirmReal(true);
        else void save(true);
    };

    return (
        <section className="panel p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="max-w-xl">
                    <h2 className="flex items-center gap-3 font-semibold text-gray-900">Automatisation {isActive && <StatusPill tone="success">Active</StatusPill>}</h2>
                    <p className="mt-1 text-sm leading-relaxed text-gray-500">Les nouvelles lignes sont fabriquées dès leur ajout, puis publiées à la date indiquée dans la feuille, sans relecture et même si vous êtes absent.</p>
                </div>
                {isActive
                    ? <Button variant="outline" onClick={() => void save(false)} loading={saving}>Arrêter</Button>
                    : <Button variant="secondary" onClick={handleActivate} loading={saving}>Activer</Button>}
            </div>
            <label htmlFor="auto-mode" className="field-label mt-5">À l’échéance</label>
            <select id="auto-mode" className="field max-w-md" value={mode} onChange={(event) => setMode(event.target.value as AutoPublicationMode)} disabled={isActive || saving}>
                <option value="SIMULATION">Simuler, sans rien envoyer</option>
                <option value="REAL_ALLOWED">Publier pour de vrai</option>
            </select>
            {sendingOff && mode === 'REAL_ALLOWED' && (
                <Notice tone="info" className="mt-4" title="L’envoi est désactivé" action={<Link to="/settings?tab=publication" className="font-semibold underline underline-offset-2">Activer l’envoi</Link>}>
                    Les vidéos seront fabriquées et conservées, sans partir vers vos réseaux.
                </Notice>
            )}
            {!sendingOff && mode === 'REAL_ALLOWED' && <TestQualityNotice className="mt-4" />}
            {confirmReal && (
                <ConfirmDialog
                    title="Publier sans relecture ?"
                    description="Chaque nouvelle ligne de la feuille sera publiée à sa date sur vos comptes, sans autre confirmation. Vous pourrez arrêter à tout moment."
                    confirmLabel="Autoriser et activer"
                    danger={false}
                    loading={saving}
                    onConfirm={() => void save(true, true)}
                    onClose={() => setConfirmReal(false)}
                />
            )}
        </section>
    );
};

export default AutoPublishPanel;
