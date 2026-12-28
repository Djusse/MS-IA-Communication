/** Copie un texte. Renvoie faux si le navigateur refuse (page non sécurisée, droit bloqué). */
export const copyText = async (text: string): Promise<boolean> => {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
};
