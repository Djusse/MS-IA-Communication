/** Page de connexion. */
import { useState, type FormEvent } from 'react';
import { Lock, Mail } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import AuthContainer from '../components/AuthContainer';
import Button from '../components/Button';
import { IconField } from '../components/ui/IconField';
import { PasswordField } from '../components/ui/PasswordField';
import { useAuth } from '../context/AuthContext';

const Login = () => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const { login, loading, error } = useAuth();
    const navigate = useNavigate();

    const handleSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (await login(email.trim(), password)) navigate('/dashboard');
    };

    return (
        <AuthContainer
            title="Bon retour parmi nous"
            description="Connectez-vous pour retrouver vos projets et vos vidéos."
            footer={(
                <>
                    Pas encore de compte ?{' '}
                    <Link to="/register" className="font-semibold text-primary hover:underline">Créer un compte</Link>
                </>
            )}
        >
            <form onSubmit={handleSubmit} className="space-y-5">
                <IconField
                    id="email"
                    label="Adresse e-mail"
                    icon={Mail}
                    type="email"
                    autoComplete="email"
                    placeholder="nom@entreprise.com"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                />
                <PasswordField
                    id="password"
                    label="Mot de passe"
                    icon={Lock}
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                />
                {error && (
                    <p role="alert" className="animate-shake rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-700">{error}</p>
                )}
                <Button type="submit" size="lg" fullWidth loading={loading} loadingText="Connexion…">Se connecter</Button>
            </form>
        </AuthContainer>
    );
};

export default Login;
