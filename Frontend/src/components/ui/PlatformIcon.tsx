/** Icône et nom officiel de chaque réseau social. */
import { Globe } from 'lucide-react';

const PLATFORMS: Record<string, { label: string; color: string; path: string }> = {
    TIKTOK: {
        label: 'TikTok',
        color: '#010101',
        path: 'M19.6 6.8a4.8 4.8 0 0 1-3.8-4.3V2h-3.4v13.7a2.9 2.9 0 1 1-2-2.8V9.4a6.3 6.3 0 1 0 5.4 6.3v-7a8.2 8.2 0 0 0 4.8 1.5V6.9l-1-.1Z',
    },
    LINKEDIN: {
        label: 'LinkedIn',
        color: '#0a66c2',
        path: 'M20.4 2H3.6A1.6 1.6 0 0 0 2 3.6v16.8A1.6 1.6 0 0 0 3.6 22h16.8a1.6 1.6 0 0 0 1.6-1.6V3.6A1.6 1.6 0 0 0 20.4 2ZM8 19H5V9.6h3V19ZM6.5 8.3a1.7 1.7 0 1 1 0-3.5 1.7 1.7 0 0 1 0 3.5ZM19 19h-3v-4.6c0-1.1 0-2.5-1.5-2.5S12.800 13.100 12.800 14.300V19h-3V9.6h2.900v1.300c.4-.8 1.400-1.500 2.800-1.500 3 0 3.500 2 3.500 4.500V19Z',
    },
    YOUTUBE: {
        label: 'YouTube',
        color: '#ff0000',
        path: 'M23.500 6.500a3 3 0 0 0-2.100-2.100C19.500 4 12 4 12 4s-7.500 0-9.400.4A3 3 0 0 0 .5 6.500C0 8.400 0 12 0 12s0 3.600.5 5.500a3 3 0 0 0 2.100 2.100C4.500 20 12 20 12 20s7.500 0 9.400-.4a3 3 0 0 0 2.100-2.100C24 15.600 24 12 24 12s0-3.600-.5-5.500ZM9.600 15.500v-7l6.300 3.500-6.300 3.500Z',
    },
    FACEBOOK: {
        label: 'Facebook',
        color: '#0866ff',
        path: 'M24 12a12 12 0 1 0-13.900 11.900v-8.400H7.100V12h3V9.400c0-3 1.800-4.700 4.500-4.700 1.300 0 2.700.2 2.700.2v3h-1.500c-1.500 0-2 .9-2 1.900V12h3.400l-.5 3.500h-2.800v8.400A12 12 0 0 0 24 12Z',
    },
    INSTAGRAM: {
        label: 'Instagram',
        color: '#d62976',
        path: 'M12 2c2.700 0 3 0 4.100.1 1 0 1.700.2 2.400.5.700.2 1.200.6 1.700 1.100.5.5.900 1.100 1.100 1.700.3.700.4 1.400.5 2.400.1 1.100.1 1.400.1 4.200s0 3-.1 4.100c0 1-.2 1.700-.5 2.400-.2.700-.6 1.200-1.100 1.700-.5.5-1.100.9-1.700 1.100-.7.3-1.400.5-2.400.5-1.100.1-1.400.1-4.100.1s-3 0-4.100-.1c-1 0-1.700-.2-2.400-.5a4.700 4.700 0 0 1-2.800-2.800c-.3-.7-.5-1.400-.5-2.400C2 15 2 14.700 2 12s0-3 .1-4.200c0-1 .2-1.700.5-2.400A4.700 4.700 0 0 1 5.400 2.600c.7-.3 1.400-.5 2.400-.5H12Zm0 4.900a5.100 5.100 0 1 0 0 10.200 5.100 5.100 0 0 0 0-10.200Zm0 8.400a3.300 3.300 0 1 1 0-6.600 3.300 3.300 0 0 1 0 6.600Zm6.500-8.600a1.200 1.200 0 1 1-2.400 0 1.200 1.200 0 0 1 2.400 0Z',
    },
};

/** Le serveur suffixe les publications passées par Zernio (« tiktok_zernio »). */
const find = (platform: string) => PLATFORMS[platform.toUpperCase().replace(/_ZERNIO$/, '')];

/** Nom lisible d'un réseau, à partir de n'importe quelle casse. */
export const platformLabel = (platform: string): string => find(platform)?.label ?? platform;

export const PlatformIcon = ({ platform, className = 'h-4 w-4' }: { platform: string; className?: string }) => {
    const entry = find(platform);
    if (!entry) return <Globe className={`${className} text-gray-500`} aria-label={platform} />;
    return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} fill={entry.color} role="img" aria-label={entry.label}>
            <path d={entry.path} />
        </svg>
    );
};
