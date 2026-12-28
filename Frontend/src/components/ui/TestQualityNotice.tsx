/** Prévient, avant la fabrication, qu'une vidéo de qualité Test ne sera pas publiée. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getVideoSettings } from '../../api/videoSettings';
import { Notice } from './Notice';

export const TestQualityNotice = ({ className = '' }: { className?: string }) => {
    const [isTest, setIsTest] = useState(false);

    useEffect(() => {
        let cancelled = false;
        getVideoSettings()
            .then(({ quality }) => { if (!cancelled) setIsTest(quality === 'test'); })
            .catch(() => { /* Le serveur simule de toute façon l'envoi d'une vidéo de test. */ });
        return () => { cancelled = true; };
    }, []);

    if (!isTest) return null;
    return (
        <Notice
            tone="warning"
            className={className}
            title="Qualité Test : la publication sera simulée"
            action={<Link to="/settings?tab=quality" className="font-semibold underline underline-offset-2">Changer la qualité</Link>}
        >
            Une vidéo fabriquée maintenant servira d’essai et ne partira pas vers vos réseaux.
        </Notice>
    );
};
