/** Vignette d'un fond, servie par l'application plutôt que par le stockage public. */
import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { getBackgroundThumbnail, type BackgroundItem } from '../../api/branding';

/** Une même image sert à plusieurs endroits de la page : une seule demande suffit. */
const cache = new Map<string, Promise<string>>();

const load = (id: string): Promise<string> => {
    const known = cache.get(id);
    if (known) return known;
    const request = getBackgroundThumbnail(id)
        .catch(() => new Promise<void>((resolve) => { window.setTimeout(resolve, 1500); }).then(() => getBackgroundThumbnail(id)))
        .then((blob) => URL.createObjectURL(blob));
    cache.set(id, request);
    request.catch(() => cache.delete(id));
    return request;
};

const BackgroundThumbnail = ({ background }: { background: BackgroundItem }) => {
    const [image, setImage] = useState<{ id: string; url: string | null } | null>(null);
    const url = image?.id === background.id ? image.url : undefined;

    useEffect(() => {
        let active = true;
        load(background.id)
            // Dernier recours : l'adresse d'origine de l'image.
            .catch(() => background.url)
            .then((loaded) => { if (active) setImage({ id: background.id, url: loaded }); });
        return () => { active = false; };
    }, [background.id, background.url]);

    if (url === null) return <span className="flex h-full w-full items-center justify-center bg-gray-100 text-gray-400"><ImageOff className="h-5 w-5" aria-hidden="true" /></span>;
    if (!url) return <span className="block h-full w-full animate-pulse bg-gray-200" />;
    return <img src={url} alt="" className="h-full w-full object-cover" onError={() => setImage({ id: background.id, url: null })} />;
};

export default BackgroundThumbnail;
