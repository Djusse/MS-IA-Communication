/** Bouton qui ouvre le changement de date ou l'annulation d'un envoi. */
import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import Button from '../Button';
import ScheduleDialog, { type ScheduledContent } from './ScheduleDialog';

const ScheduleButton = ({ item, onChanged }: { item: ScheduledContent; onChanged: () => void }) => {
    const [open, setOpen] = useState(false);
    return (
        <>
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                <CalendarClock className="h-4 w-4" aria-hidden="true" /> {item.status === 'CANCELLED' ? 'Reprogrammer' : 'Modifier l’envoi'}
            </Button>
            {open && <ScheduleDialog item={item} onClose={() => setOpen(false)} onChanged={onChanged} />}
        </>
    );
};

export default ScheduleButton;
