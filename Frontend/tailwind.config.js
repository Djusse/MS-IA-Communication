/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            fontFamily: {
                sans: ['"Figtree Variable"', 'system-ui', 'Segoe UI', 'sans-serif'],
            },
            colors: {
                // Bleu Megasoft : une seule échelle pour toute l'application.
                brand: {
                    50: '#eff6fd',
                    100: '#dcebfa',
                    200: '#bcd8f4',
                    300: '#8dbdeb',
                    400: '#569cdd',
                    500: '#2f7fcb',
                    600: '#1c66b0',
                    700: '#17528f',
                    800: '#164575',
                    900: '#143a61',
                },
                // Fond de la navigation, accordé au logo clair.
                ink: {
                    DEFAULT: '#0e1f33',
                    soft: '#1a2f49',
                    line: '#26405f',
                },
                primary: {
                    DEFAULT: '#1c66b0',
                    hover: '#17528f',
                },
            },
            boxShadow: {
                card: '0 1px 2px rgba(14, 31, 51, 0.05)',
                pop: '0 12px 32px -8px rgba(14, 31, 51, 0.22), 0 2px 6px rgba(14, 31, 51, 0.08)',
            },
        },
    },
    plugins: [],
}
