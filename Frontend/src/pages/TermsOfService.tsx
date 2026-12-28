import LegalPage from '../components/layout/LegalPage';

const SECTIONS = [
    {
        title: '1. Acceptation des Conditions',
        content: `En accédant et en utilisant CamerFlowVideo, vous acceptez d'être lié par ces Conditions d'Utilisation. Si vous n'acceptez pas ces conditions, veuillez ne pas utiliser notre service.`
    },
    {
        title: '2. Description du Service',
        content: `CamerFlowVideo est une plateforme de génération automatique de vidéos par intelligence artificielle. Notre service permet aux utilisateurs de créer, personnaliser et publier des vidéos générées par IA sur diverses plateformes de réseaux sociaux, dont TikTok.`
    },
    {
        title: '3. Intégration TikTok',
        content: `Notre application utilise l'API TikTok for Developers pour permettre la publication de contenu. En connectant votre compte TikTok, vous autorisez CamerFlowVideo à publier du contenu en votre nom. Tout contenu généré par IA est automatiquement marqué comme tel (AIGC) conformément aux politiques TikTok. Vous pouvez révoquer l'accès à tout moment depuis les paramètres de votre compte TikTok.`
    },
    {
        title: '4. Contenu Généré par IA',
        content: `CamerFlowVideo utilise des modèles d'intelligence artificielle pour générer du contenu vidéo. L'utilisateur est responsable du contenu final publié sur les plateformes sociales. Vous acceptez de ne pas utiliser le service pour créer du contenu illégal, trompeur, ou violant les droits de tiers.`
    },
    {
        title: '5. Propriété Intellectuelle',
        content: `Les vidéos générées via CamerFlowVideo vous appartiennent. CamerFlowVideo conserve les droits sur sa technologie, ses algorithmes et son infrastructure.`
    },
    {
        title: '6. Limitation de Responsabilité',
        content: `CamerFlowVideo est fourni "tel quel". Nous ne garantissons pas l'exactitude, la disponibilité ou la pertinence du contenu généré. Nous ne sommes pas responsables des conséquences de la publication de vidéos sur des plateformes tierces.`
    },
    {
        title: '7. Résiliation',
        content: `Nous nous réservons le droit de suspendre ou résilier votre accès en cas de violation de ces conditions ou des politiques des plateformes tierces intégrées.`
    },
    {
        title: '8. Contact',
        content: 'Pour toute question concernant ces conditions, contactez-nous : support@camerflowvideo.com'
    }
];

const TermsOfService = () => (
    <LegalPage title="Conditions d'utilisation" updatedAt="4 mars 2026" sections={SECTIONS} />
);

export default TermsOfService;
