import { createContext, useContext } from 'react';

export type ToastTone = 'success' | 'error' | 'info';
export type Notify = (message: string, tone?: ToastTone) => void;

export const ToastContext = createContext<Notify>(() => undefined);

/** Affiche un message bref : `const notify = useToast(); notify('Enregistré')`. */
export const useToast = (): Notify => useContext(ToastContext);
