/** Détail d'un envoi : changer sa date, l'annuler ou le reprogrammer. */
import { useState, type FormEvent } from 'react';
import { ArrowRight, ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cancelScheduled, moveScheduled, type ScheduleItem } from '../../api/schedule';
import { formatPlannedDate, toInputDate } from '../../utils/date';
import { errorMessage } from '../../utils/errors';
import Button from '../Button';
import { Modal } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { platformLabel } from '../ui/PlatformIcon';
import { StatusPill } from '../ui/StatusPill';
import { useToast } from '../ui/toastContext';
import { isEditable, SCHEDULE_STATUS } from './scheduleStatus';

export type ScheduledContent = Pick<ScheduleItem, 'id' | 'kind' | 'title' | 'platform' | 'date' | 'status'>
    & Partial<Pick<ScheduleItem, 'message' | 'url' | 'link'>>;

interface ScheduleDialogProps {
    item: ScheduledContent;
    onClose: () => void;
    onChanged: () => void;
}

const ScheduleDialog = ({ item, onClose, onChanged }: ScheduleDialogProps) => {
    const notify = useToast();
    const initial = item.date.slice(0, 16);
    const [day, setDay] = useState(initial.slice(0, 10));
    const [time, setTime] = useState(initial.slice(11));
    const [busy, setBusy] = useState<'move' | 'cancel' | null>(null);
    const [error, setError] = useState<string | null>(null);
    const { label, tone } = SCHEDULE_STATUS[item.status];
    const cancelled = item.status === 'CANCELLED';
    const chosen = `${day}T${time}`;
    const formId = `schedule-${item.id}`;

    const run = async (step: 'move' | 'cancel', task: () => Promise<void>, done: string) => {
        setBusy(step);
        setError(null);
        try {
            await task();
            notify(done);
            onChanged();
            onClose();
        } catch (failure) {
            setError(errorMessage(failure, 'Le changement n’a pas pu être enregistré.'));
            setBusy(null);
        }
    };

    const handleMove = (event: FormEvent) => {
        event.preventDefault();
        void run('move', () => moveScheduled(item.kind, item.id, chosen), `Envoi programmé le ${formatPlannedDate(chosen)}.`);
    };

    return (
        <Modal
            title={item.title}
            description={`${platformLabel(item.platform)}, ${cancelled ? 'était prévu le' : 'le'} ${formatPlannedDate(item.date)}`}
            onClose={onClose}
            locked={busy !== null}
            footer={isEditable(item.status) && (
                <>
                    {!cancelled && (
                        <Button
                            variant="outline"
                            className="text-red-700"
                            disabled={busy !== null}
                            loading={busy === 'cancel'}
                            onClick={() => void run('cancel', () => cancelScheduled(item.kind, item.id), 'Envoi annulé. Le contenu est conservé.')}
                        >
                            Annuler l’envoi
                        </Button>
                    )}
                    <Button type="submit" form={formId} disabled={busy !== null || !day || !time || (!cancelled && chosen === initial)} loading={busy === 'move'}>
                        {cancelled ? 'Reprogrammer' : 'Changer la date'}
                    </Button>
                </>
            )}
        >
            <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                    <StatusPill tone={tone}>{label}</StatusPill>
                    <span className="flex flex-wrap gap-4 font-semibold text-primary">
                        {item.url?.startsWith('https://') && (
                            <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5">Voir en ligne <ExternalLink className="h-4 w-4" aria-hidden="true" /></a>
                        )}
                        {item.link && <Link to={item.link} className="inline-flex items-center gap-1.5">Voir le contenu <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>}
                    </span>
                </div>
                {item.message && <Notice tone={item.status === 'FAILED' ? 'danger' : 'warning'}>{item.message}</Notice>}
                {isEditable(item.status) && (
                    <form id={formId} onSubmit={handleMove} className="grid grid-cols-2 gap-4">
                        <div>
                            <label htmlFor={`${formId}-day`} className="field-label">Date</label>
                            <input id={`${formId}-day`} type="date" required className="field" value={day} min={toInputDate(new Date()).slice(0, 10)} onChange={(event) => setDay(event.target.value)} />
                        </div>
                        <div>
                            <label htmlFor={`${formId}-time`} className="field-label">Heure</label>
                            <input id={`${formId}-time`} type="time" required className="field" value={time} onChange={(event) => setTime(event.target.value)} />
                        </div>
                    </form>
                )}
                {error && <Notice tone="danger">{error}</Notice>}
            </div>
        </Modal>
    );
};

export default ScheduleDialog;
