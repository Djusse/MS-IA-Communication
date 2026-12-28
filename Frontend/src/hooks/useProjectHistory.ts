/** Charge un historique et le nom du projet auquel il appartient. */
import { useCallback, useEffect, useState } from 'react';
import { getProject } from '../api/projects';
import { errorMessage } from '../utils/errors';

export const useProjectHistory = <T,>(projectId: string, fetchItems: (projectId: string) => Promise<T[]>) => {
    const [items, setItems] = useState<T[] | null>(null);
    const [projectName, setProjectName] = useState('');
    const [error, setError] = useState<string | null>(null);

    const reload = useCallback(() => fetchItems(projectId)
        .then((loaded) => {
            setItems(loaded);
            setError(null);
        })
        .catch((failure) => setError(errorMessage(failure, 'L’historique n’a pas pu être chargé.'))), [projectId, fetchItems]);

    useEffect(() => {
        void reload();
        getProject(projectId).then(({ name }) => setProjectName(name)).catch(() => undefined);
    }, [projectId, reload]);

    return { items, projectName, error, reload };
};
