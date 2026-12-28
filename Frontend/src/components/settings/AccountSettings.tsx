/** Nom affiché, mot de passe et langue du menu. */
import { useEffect, useState, type FormEvent } from 'react';
import { changePassword, updateProfile } from '../../api/users';
import { useAuth } from '../../context/AuthContext';
import { useTranslation, type Language } from '../../context/LanguageContext';
import { errorMessage } from '../../utils/errors';
import { isPasswordValid } from '../../utils/password';
import Button from '../Button';
import { Notice } from '../ui/Notice';
import { PasswordField } from '../ui/PasswordField';
import { PasswordRules } from '../ui/PasswordRules';
import { useToast } from '../ui/toastContext';
import { SettingsSection } from './SettingsSection';

const ProfileForm = () => {
    const notify = useToast();
    const { user, updateUser } = useAuth();
    const saved = user?.name ?? '';
    const [name, setName] = useState(saved);
    const [saving, setSaving] = useState(false);

    useEffect(() => setName(saved), [saved]);

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setSaving(true);
        try {
            updateUser(await updateProfile(name.trim()));
            notify('Profil enregistré.');
        } catch (error) {
            notify(errorMessage(error, 'Le profil n’a pas pu être enregistré.'), 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
            <div>
                <label htmlFor="profile-name" className="field-label">Nom</label>
                <input id="profile-name" className="field" value={name} maxLength={100} autoComplete="name" disabled={!user} onChange={(event) => setName(event.target.value)} />
            </div>
            <div>
                <label htmlFor="profile-email" className="field-label">Adresse e-mail</label>
                <input id="profile-email" className="field" value={user?.email ?? ''} disabled />
            </div>
            <div className="sm:col-span-2">
                <Button type="submit" loading={saving} disabled={!user || !name.trim() || name.trim() === saved}>Enregistrer</Button>
            </div>
        </form>
    );
};

const PasswordForm = () => {
    const notify = useToast();
    const [current, setCurrent] = useState('');
    const [next, setNext] = useState('');
    const [confirmation, setConfirmation] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const mismatch = confirmation !== '' && confirmation !== next;

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setSaving(true);
        setError(null);
        try {
            await changePassword(current, next);
            setCurrent('');
            setNext('');
            setConfirmation('');
            notify('Mot de passe modifié.');
        } catch (failure) {
            setError(errorMessage(failure, 'Le mot de passe n’a pas pu être modifié.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2 sm:w-1/2 sm:pr-2">
                <PasswordField label="Mot de passe actuel" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} />
            </div>
            <PasswordField label="Nouveau mot de passe" autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} hint={<PasswordRules value={next} />} />
            <PasswordField
                label="Confirmer le nouveau mot de passe"
                autoComplete="new-password"
                value={confirmation}
                aria-invalid={mismatch}
                onChange={(event) => setConfirmation(event.target.value)}
                hint={mismatch && <p className="mt-2 text-xs text-red-700">Les deux mots de passe sont différents.</p>}
            />
            {error && <Notice tone="danger" className="sm:col-span-2">{error}</Notice>}
            <div className="sm:col-span-2">
                <Button type="submit" loading={saving} disabled={!current || !isPasswordValid(next) || confirmation !== next}>Changer le mot de passe</Button>
            </div>
        </form>
    );
};

export const AccountSettings = () => {
    const { language, setLanguage, availableLanguages } = useTranslation();
    return (
        <>
            <SettingsSection title="Profil"><ProfileForm /></SettingsSection>
            <SettingsSection title="Mot de passe"><PasswordForm /></SettingsSection>
            <SettingsSection title="Langue" description="L’anglais s’applique au menu et au tableau de bord. Les autres écrans sont en français.">
                <select aria-label="Langue" className="field sm:w-1/2" value={language} onChange={(event) => setLanguage(event.target.value as Language)}>
                    {availableLanguages.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
                </select>
            </SettingsSection>
        </>
    );
};
