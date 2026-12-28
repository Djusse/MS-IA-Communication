/** Dernière vérification avant un envoi réel, visible par le public. */
import Button from '../../../Button';
import { Modal } from '../../../ui/Modal';
import { platformLabel } from '../../../ui/PlatformIcon';

interface PublicationConfirmationModalProps {
    platforms: Array<{ id: string; accountName: string | null }>;
    when: string;
    onCancel: () => void;
    onConfirm: () => void;
}

const PublicationConfirmationModal = ({ platforms, when, onCancel, onConfirm }: PublicationConfirmationModalProps) => (
    <Modal
        title="Publier pour de vrai ?"
        description="La vidéo sera visible par tout le monde sur ces comptes."
        onClose={onCancel}
        footer={(
            <>
                <Button variant="outline" onClick={onCancel}>Annuler</Button>
                <Button onClick={onConfirm}>Confirmer la publication</Button>
            </>
        )}
    >
        <dl className="space-y-3 text-sm">
            {platforms.map(({ id, accountName }) => (
                <div key={id} className="flex justify-between gap-6">
                    <dt className="text-gray-500">{platformLabel(id)}</dt>
                    <dd className="text-right font-medium text-gray-900">{accountName ?? 'Compte connecté'}</dd>
                </div>
            ))}
            <div className="flex justify-between gap-6 border-t border-gray-200 pt-3">
                <dt className="text-gray-500">Quand</dt>
                <dd className="text-right font-medium text-gray-900">{when}</dd>
            </div>
        </dl>
    </Modal>
);

export default PublicationConfirmationModal;
