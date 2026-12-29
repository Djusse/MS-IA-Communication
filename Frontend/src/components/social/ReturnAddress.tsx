/** Adresse de retour à déclarer chez le réseau, sans laquelle il refuse la connexion. */
import { Copy } from 'lucide-react';
import { copyText } from '../../utils/clipboard';
import Button from '../Button';
import { useToast } from '../ui/toastContext';

const CONSOLES: Record<string, { url: string; link: string; field: string }> = {
    youtube: { url: 'https://console.cloud.google.com/auth/clients', link: 'Ouvrir Google Cloud', field: 'Dans votre identifiant client, ajoutez-la sous « URI de redirection autorisés »' },
    facebook: { url: 'https://developers.facebook.com/apps', link: 'Ouvrir Meta for Developers', field: 'Dans « Facebook Login », ajoutez-la sous « URI de redirection OAuth valides »' },
    instagram: { url: 'https://developers.facebook.com/apps', link: 'Ouvrir Meta for Developers', field: 'Dans « Facebook Login », ajoutez-la sous « URI de redirection OAuth valides »' },
    linkedin: { url: 'https://www.linkedin.com/developers/apps', link: 'Ouvrir LinkedIn Developers', field: 'Dans l’onglet « Auth », ajoutez-la aux adresses de redirection' },
    tiktok: { url: 'https://developers.tiktok.com/apps', link: 'Ouvrir TikTok for Developers', field: 'Dans « Login Kit », ajoutez-la aux adresses de redirection' },
};

const ReturnAddress = ({ network, address }: { network: string; address: string }) => {
    const notify = useToast();
    const place = CONSOLES[network];
    const copy = async () => {
        if (await copyText(address)) notify('Adresse copiée.');
        else notify('La copie a échoué. Sélectionnez l’adresse à la main.', 'error');
    };
    return (
        <div className="text-sm">
            <p className="font-medium text-gray-700">Adresse de retour</p>
            <div className="mt-1.5 flex items-center gap-2">
                <code className="min-w-0 flex-1 break-all rounded-lg border border-gray-200 bg-white px-3 py-2 text-gray-900">{address}</code>
                <Button type="button" size="sm" variant="outline" onClick={() => void copy()}><Copy className="h-4 w-4" aria-hidden="true" /> Copier</Button>
            </div>
            {place && <p className="mt-2 text-gray-600">{place.field}. <a href={place.url} target="_blank" rel="noreferrer" className="font-medium text-brand-700 underline">{place.link}</a></p>}
        </div>
    );
};

export default ReturnAddress;
