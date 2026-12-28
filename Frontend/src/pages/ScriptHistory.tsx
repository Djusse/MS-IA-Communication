/** Versions du script d'un projet. */
import { useState } from 'react';
import { Copy, FileText, Trash2 } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { deleteScriptVersion, duplicateScriptVersion, getScriptHistory, type ScriptHistoryItem } from '../api/scripts';
import HistoryPage from '../components/project/HistoryPage';
import { ConfirmDialog } from '../components/ui/Modal';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/toastContext';
import { useProjectHistory } from '../hooks/useProjectHistory';
import { formatDateTime } from '../utils/date';
import { errorMessage } from '../utils/errors';

const ScriptHistory = () => {
    const { projectId = '' } = useParams<{ projectId: string }>();
    const { items, projectName, error, reload } = useProjectHistory(projectId, getScriptHistory);
    const notify = useToast();
    const [deleting, setDeleting] = useState<ScriptHistoryItem | null>(null);
    const [busy, setBusy] = useState(false);

    const run = async (task: () => Promise<void>, success: string) => {
        setBusy(true);
        try {
            await task();
            await reload();
            notify(success);
            setDeleting(null);
        } catch (failure) {
            notify(errorMessage(failure, 'L’opération n’a pas abouti.'), 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <HistoryPage
            title="Historique des scripts"
            projectName={projectName}
            items={items}
            error={error}
            empty={{ icon: FileText, title: 'Aucun script pour l’instant', description: 'Chaque version écrite pour ce projet apparaîtra ici.' }}
            renderItem={(script) => (
                <li key={script.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                    <div className="min-w-0 flex-1">
                        <Link to={`/projects/${projectId}/script?versionId=${script.id}`} className="font-semibold text-gray-900 hover:text-brand-700">Version {script.version}</Link>
                        <p className="text-sm text-gray-500">{formatDateTime(script.updated_at)}</p>
                    </div>
                    <StatusPill tone={script.status === 'validated' ? 'success' : 'neutral'}>{script.status === 'validated' ? 'Validé' : 'À valider'}</StatusPill>
                    <div className="flex">
                        <button type="button" disabled={busy} title="Dupliquer" aria-label={`Dupliquer la version ${script.version}`} onClick={() => void run(() => duplicateScriptVersion(script.id), 'Version dupliquée.')} className="rounded-lg p-2.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900"><Copy className="h-4 w-4" /></button>
                        <button type="button" disabled={busy} title="Supprimer" aria-label={`Supprimer la version ${script.version}`} onClick={() => setDeleting(script)} className="rounded-lg p-2.5 text-gray-500 hover:bg-red-50 hover:text-red-700"><Trash2 className="h-4 w-4" /></button>
                    </div>
                </li>
            )}
        >
            {deleting && (
                <ConfirmDialog
                    title={`Supprimer la version ${deleting.version} ?`}
                    description="Ce texte sera perdu. Les vidéos déjà fabriquées ne changent pas."
                    confirmLabel="Supprimer"
                    loading={busy}
                    onConfirm={() => void run(() => deleteScriptVersion(deleting.id), 'Version supprimée.')}
                    onClose={() => setDeleting(null)}
                />
            )}
        </HistoryPage>
    );
};

export default ScriptHistory;
