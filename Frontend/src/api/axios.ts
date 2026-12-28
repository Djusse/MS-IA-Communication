/**
 * Configuration Axios - Client HTTP centralisé avec intercepteurs
 *
 * Ce fichier configure le client HTTP Axios utilisé dans toute l'application :
 * 1. Configuration de base avec proxy Vite pour le développement
 * 2. Intercepteur de requête : Ajout automatique du token JWT
 * 3. Intercepteur de réponse : Gestion centralisée des erreurs 401
 * 4. Préfixage automatique des URLs avec /api
 *
 * Fonctionnalités principales :
 * - Injection automatique du token Bearer dans les headers
 * - Redirection automatique vers /login en cas de 401
 * - Configuration compatible avec le proxy de développement Vite
 *
 * @author CamerFlowVideo Team
 * @version 1.0.0
 */

import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';

// URL de base utilisant le proxy Vite pour le développement
// En production, cette URL sera remplacée par l'URL réelle du serveur
const API_URL = "/";

interface RefreshResponse {
  access_token: string;
  refresh_token?: string;
}

type RetriableRequestConfig = InternalAxiosRequestConfig & {
  _authRetry?: boolean;
};

let refreshPromise: Promise<string | null> | null = null;

const refreshAccessToken = async (): Promise<string | null> => {
  const refreshToken = localStorage.getItem('refresh_token');
  if (!refreshToken) return null;

  if (!refreshPromise) {
    refreshPromise = axios
      .post<RefreshResponse>(`${API_URL}api/auth/refresh`, {
        refresh_token: refreshToken,
      })
      .then(({ data }) => {
        if (!data.access_token) return null;
        localStorage.setItem('token', data.access_token);
        if (data.refresh_token) {
          localStorage.setItem('refresh_token', data.refresh_token);
        }
        return data.access_token;
      })
      .catch(() => null)
      .finally(() => {
        refreshPromise = null;
      });
  }

  return refreshPromise;
};

// Création de l'instance Axios avec configuration de base
const api = axios.create({
  baseURL: API_URL,
});

/**
 * Intercepteur de requête - S'exécute avant chaque envoi
 *
 * Fonctionnalités :
 * 1. Préfixage automatique des URLs avec /api
 * 2. Ajout du token JWT pour les endpoints privés
 * 3. Exclusion des endpoints publics de l'authentification
 */
api.interceptors.request.use(
  (config) => {
    // Préfixage automatique des URLs avec /api
    // Exceptions : URLs externes (http) et endpoints spéciaux (/v1/, déjà préfixés)
    if (config.url && !config.url.startsWith('http') && !config.url.startsWith('/api') && !config.url.startsWith('/v1')) {
      config.url = `/api${config.url.startsWith('/') ? '' : '/'}${config.url}`;
    }

    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    return config;
  },
  (error) => {
    // Gestion des erreurs de configuration de requête
    return Promise.reject(error);
  }
);

/**
 * Intercepteur de réponse - S'exécute après chaque réponse
 *
 * Fonctionnalités :
 * 1. Gestion centralisée des erreurs 401 (non autorisé)
 * 2. Nettoyage automatique du token invalide
 * 3. Redirection forcée vers la page de connexion
 */
api.interceptors.response.use(
  // En cas de succès, retourner la réponse telle quelle
  (response) => response,

  // En cas d'erreur, tenter de renouveler le JWT avant de déconnecter l'utilisateur.
  async (error: AxiosError) => {
    const config = error.config as RetriableRequestConfig | undefined;
    const isUnauthorized = error.response?.status === 401;
    const isRefreshRequest = config?.url?.includes('/auth/refresh');

    if (isUnauthorized && config && !config._authRetry && !isRefreshRequest) {
      config._authRetry = true;
      const accessToken = await refreshAccessToken();

      if (accessToken) {
        config.headers.Authorization = `Bearer ${accessToken}`;
        return api.request(config);
      }
    }

    if (isUnauthorized) {
      localStorage.removeItem('token');
      localStorage.removeItem('refresh_token');

      // Redirection forcée uniquement après échec du renouvellement.
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }

    return Promise.reject(error);
  }
);

// Export de l'instance Axios configurée pour utilisation dans toute l'application
export default api;
