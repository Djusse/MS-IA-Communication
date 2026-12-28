/** Règles de mot de passe, identiques à celles vérifiées par le serveur. */
export const PASSWORD_RULES: Array<{ label: string; test: (value: string) => boolean }> = [
    { label: '12 caractères', test: (value) => value.length >= 12 },
    { label: 'une majuscule', test: (value) => /[A-Z]/.test(value) },
    { label: 'une minuscule', test: (value) => /[a-z]/.test(value) },
    { label: 'un chiffre', test: (value) => /\d/.test(value) },
    { label: 'un symbole', test: (value) => /[!@#$%^&*()_+\-=[\]{};:"\\|,.<>/?]/.test(value) },
];

export const isPasswordValid = (value: string): boolean => PASSWORD_RULES.every(({ test }) => test(value));
