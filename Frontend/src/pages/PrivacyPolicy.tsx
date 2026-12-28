import LegalPage from '../components/layout/LegalPage';

const SECTIONS = [
    {
        title: '1. Données Collectées',
        content: `CamerFlowVideo collecte les données suivantes :
            • Informations de compte : email, nom d'utilisateur, mot de passe (chiffré)
            • Connexions sociales : tokens OAuth chiffrés pour TikTok, LinkedIn, YouTube
            • Contenu généré : scripts, vidéos et métadonnées de publication
            • Données d'usage : logs d'activité pour améliorer le service`
    },
    {
        title: '2. Intégration TikTok et Données OAuth',
        content: `Lorsque vous connectez votre compte TikTok via OAuth 2.0 :
            • Nous accédons à votre profil public TikTok (nom d'utilisateur, avatar)
            • Nous stockons un access_token chiffré (AES-256 via Fernet) pour publier en votre nom
            • Nous ne stockons jamais votre mot de passe TikTok
            • Les tokens sont révocables à tout moment depuis les paramètres TikTok
            • Nous n'accédons qu'aux scopes explicitement autorisés : video.publish, user.info.basic`
    },
    {
        title: '3. Utilisation des Données',
        content: `Vos données sont utilisées pour :
            • Fournir le service de génération et publication de vidéos
            • Améliorer nos algorithmes d'IA (données anonymisées)
            • Vous contacter en cas de problème technique
            Nous ne vendons jamais vos données à des tiers.`
    },
    {
        title: '4. Stockage et Sécurité',
        content: `• Les tokens OAuth sont chiffrés avec Fernet (AES-128-CBC) avant stockage
            • Les mots de passe sont hachés avec bcrypt
            • Les données sont stockées sur des serveurs sécurisés
            • HTTPS est utilisé pour toutes les communications`
    },
    {
        title: '5. Partage des Données',
        content: `Nous ne partageons vos données qu'avec :
            • TikTok : pour publier vos vidéos via leur API
            • Fournisseurs d'IA (Gemini, Groq, OpenAI) : pour générer le contenu
            Ces tiers ont leurs propres politiques de confidentialité.`
    },
    {
        title: '6. Vos Droits (RGPD)',
        content: `Vous avez le droit de :
            • Accéder à vos données personnelles
            • Rectifier des informations incorrectes
            • Supprimer votre compte et toutes vos données
            • Révoquer les accès OAuth à tout moment
            • Porter plainte auprès de la CNIL`
    },
    {
        title: '7. Cookies',
        content: `Nous utilisons uniquement des cookies de session nécessaires au fonctionnement de l'application. Aucun cookie de tracking ou publicitaire n'est utilisé.`
    },
    {
        title: '8. Contact DPO',
        content: `Pour exercer vos droits ou pour toute question : privacy@camerflowvideo.com
            Délégué à la Protection des Données : CamerFlowVideo Team`
    }
];

const PrivacyPolicy = () => (
    <LegalPage title="Politique de confidentialité" updatedAt="4 mars 2026" sections={SECTIONS} />
);

export default PrivacyPolicy;
