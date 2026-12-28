/** Compte de l'utilisateur connecté. */
import api from './axios';
import type { User } from './auth';

export const updateProfile = async (name: string): Promise<User> => (
    (await api.patch<User>('/users/me', { name })).data
);

export const changePassword = async (oldPassword: string, newPassword: string): Promise<void> => {
    await api.post('/users/change-password', { old_password: oldPassword, new_password: newPassword });
};
