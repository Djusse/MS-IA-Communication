/** Page de création de compte. */
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthContainer from '../components/AuthContainer';
import Button from '../components/Button';
import { PasswordField } from '../components/ui/PasswordField';
import { PasswordRules } from '../components/ui/PasswordRules';
import { useAuth } from '../context/AuthContext';
import { isPasswordValid } from '../utils/password';

const Register = () => {
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmation, setConfirmation] = useState('');
    const [formError, setFormError] = useState('');
    const { register, loading, error } = useAuth();
    const navigate = useNavigate();

    const handleSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (!isPasswordValid(password)) {
            setFormError('Le mot de passe ne respecte pas encore toutes les règles.');
            return;
        }
        if (password !== confirmation) {
            setFormError('Les deux mots de passe sont différents.');
            return;
        }
        setFormError('');
        if (await register(email.trim(), password, name.trim() || undefined)) navigate('/dashboard');
    };

    const message = formError || error;

    return (
        <AuthContainer
            title="Créer un compte"
            description="Quelques informations, puis vous créez votre première vidéo."
            footer={(
                <>
                    Déjà inscrit ?{' '}
                    <Link to="/login" className="font-semibold text-primary hover:underline">Se connecter</Link>
                </>
            )}
        >
            <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                    <label htmlFor="name" className="field-label">Nom complet</label>
                    <input id="name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} className="field" />
                </div>
                <div>
                    <label htmlFor="email" className="field-label">Adresse e-mail</label>
                    <input
                        id="email"
                        type="email"
                        autoComplete="email"
                        placeholder="nom@entreprise.com"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        required
                        className="field"
                    />
                </div>
                <PasswordField
                    id="password"
                    label="Mot de passe"
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    hint={<PasswordRules value={password} />}
                />
                <PasswordField
                    id="confirmation"
                    label="Confirmer le mot de passe"
                    autoComplete="new-password"
                    value={confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                    required
                />
                {message && (
                    <p role="alert" className="animate-shake rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-700">{message}</p>
                )}
                <Button type="submit" size="lg" fullWidth loading={loading} loadingText="Création du compte…">Créer mon compte</Button>
            </form>
        </AuthContainer>
    );
};

export default Register;
