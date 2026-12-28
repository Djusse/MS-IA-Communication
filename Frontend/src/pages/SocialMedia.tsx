import OAuthSection from '../components/social/OAuthSection';
import ZernioSection from '../components/social/ZernioSection';
import { PageHeader } from '../components/ui/PageHeader';

const SocialMediaPage = () => (
    <div className="mx-auto max-w-4xl">
        <PageHeader title="Réseaux sociaux" description="Les comptes sur lesquels vos vidéos et messages seront publiés." />
        <div className="space-y-6">
            <ZernioSection />
            <OAuthSection />
        </div>
    </div>
);

export default SocialMediaPage;
