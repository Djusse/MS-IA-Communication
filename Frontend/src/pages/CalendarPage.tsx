/** Calendrier des publications : ce qui va partir, ce qui est parti, et de quoi le changer. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { getSchedule, type ScheduleItem } from '../api/schedule';
import Button from '../components/Button';
import ScheduleDialog from '../components/schedule/ScheduleDialog';
import { SCHEDULE_STATUS } from '../components/schedule/scheduleStatus';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { Notice } from '../components/ui/Notice';
import { PageHeader } from '../components/ui/PageHeader';
import { PlatformIcon } from '../components/ui/PlatformIcon';
import { StatusPill } from '../components/ui/StatusPill';
import { toInputDate } from '../utils/date';
import { errorMessage } from '../utils/errors';

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const VISIBLE_PER_DAY = 3;

const dayKey = (date: Date) => toInputDate(date).slice(0, 10);
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const monthStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const formatDay = (key: string) => capitalize(new Date(`${key}T00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }));

/** Semaines complètes, du lundi au dimanche, qui couvrent le mois. */
const monthDays = (month: Date): Date[] => {
    const first = addDays(month, -((month.getDay() + 6) % 7));
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
    const weeks = Math.ceil(((month.getDay() + 6) % 7 + last.getDate()) / 7);
    return Array.from({ length: weeks * 7 }, (_, index) => addDays(first, index));
};

const muted = (item: ScheduleItem) => item.status === 'CANCELLED' || item.status === 'SIMULATED';

const Entry = ({ item, onOpen }: { item: ScheduleItem; onOpen: () => void }) => (
    <button
        type="button"
        onClick={onOpen}
        title={`${item.title}, ${SCHEDULE_STATUS[item.status].label}`}
        className={`flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs transition-colors ${item.status === 'FAILED' ? 'bg-red-50 text-red-800 hover:bg-red-100'
            : item.status === 'PUBLISHED' ? 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                : muted(item) ? 'bg-gray-100 text-gray-500 hover:bg-gray-200' : 'bg-brand-50 text-brand-900 hover:bg-brand-100'}`}
    >
        <PlatformIcon platform={item.platform} className="h-3 w-3" />
        <span className="font-semibold tabular-nums">{item.date.slice(11, 16)}</span>
        <span className={`truncate ${item.status === 'CANCELLED' ? 'line-through' : ''}`}>{item.title}</span>
        <span className="sr-only">, {SCHEDULE_STATUS[item.status].label}</span>
    </button>
);

const EntryList = ({ items, onOpen }: { items: ScheduleItem[]; onOpen: (item: ScheduleItem) => void }) => (
    <ul className="divide-y divide-gray-200">
        {items.map((item) => (
            <li key={item.id}>
                <button type="button" onClick={() => onOpen(item)} className="flex w-full items-center gap-3 py-3 text-left">
                    <span className="w-11 shrink-0 text-sm font-semibold tabular-nums text-gray-900">{item.date.slice(11, 16)}</span>
                    <PlatformIcon platform={item.platform} className="h-5 w-5" />
                    <span className="min-w-0 flex-1 truncate text-sm text-gray-900">{item.title}</span>
                    <StatusPill tone={SCHEDULE_STATUS[item.status].tone}>{SCHEDULE_STATUS[item.status].label}</StatusPill>
                </button>
            </li>
        ))}
    </ul>
);

const CalendarPage = () => {
    const [month, setMonth] = useState(() => monthStart(new Date()));
    const [loaded, setLoaded] = useState<{ month: Date; items: ScheduleItem[] } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const [opened, setOpened] = useState<ScheduleItem | null>(null);
    const [openedDay, setOpenedDay] = useState<string | null>(null);

    const days = useMemo(() => monthDays(month), [month]);

    useEffect(() => {
        const controller = new AbortController();
        getSchedule(`${dayKey(days[0])}T00:00`, `${dayKey(addDays(days[days.length - 1], 1))}T00:00`, controller.signal)
            .then((items) => {
                setLoaded({ month, items });
                setError(null);
            })
            .catch((failure) => {
                if (!controller.signal.aborted) setError(errorMessage(failure, 'Le calendrier n’a pas pu être chargé.'));
            });
        return () => controller.abort();
    }, [days, month, attempt]);

    const refresh = useCallback(() => setAttempt((value) => value + 1), []);
    const ready = loaded?.month === month;

    const byDay = useMemo(() => {
        const groups = new Map<string, ScheduleItem[]>();
        (ready ? loaded.items : []).forEach((item) => {
            const key = item.date.slice(0, 10);
            groups.set(key, [...(groups.get(key) ?? []), item]);
        });
        return groups;
    }, [loaded, ready]);

    const today = dayKey(new Date());
    const inMonth = [...byDay.keys()].filter((key) => key.startsWith(dayKey(month).slice(0, 7)));
    const planned = inMonth.flatMap((key) => byDay.get(key) ?? []).filter(({ status }) => status === 'SCHEDULED').length;
    const changeMonth = (offset: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + offset, 1));

    return (
        <div className="mx-auto max-w-6xl">
            <PageHeader title="Calendrier" description="Vos publications, jour par jour. Touchez un envoi pour changer sa date ou l’annuler." />
            {error && <Notice tone="danger" className="mb-5" action={<Button size="sm" variant="outline" onClick={refresh}>Réessayer</Button>}>{error}</Notice>}
            <section className="panel">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3 sm:px-5">
                    <h2 className="font-semibold text-gray-900">
                        {capitalize(month.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }))}
                        {ready && planned > 0 && <span className="ml-2 text-sm font-normal text-gray-500">{planned} envoi{planned > 1 ? 's' : ''} à venir</span>}
                    </h2>
                    <div className="flex items-center gap-1">
                        {!ready && !error && <Loader2 className="mr-2 h-4 w-4 animate-spin text-gray-400" aria-label="Chargement" />}
                        <Button size="sm" variant="outline" onClick={() => setMonth(monthStart(new Date()))}>Aujourd’hui</Button>
                        <button type="button" onClick={() => changeMonth(-1)} aria-label="Mois précédent" className="rounded-lg p-2 text-gray-600 hover:bg-gray-100"><ChevronLeft className="h-5 w-5" /></button>
                        <button type="button" onClick={() => changeMonth(1)} aria-label="Mois suivant" className="rounded-lg p-2 text-gray-600 hover:bg-gray-100"><ChevronRight className="h-5 w-5" /></button>
                    </div>
                </div>

                <div className="hidden md:block">
                    <div className="grid grid-cols-7 border-b border-gray-200 text-xs font-semibold text-gray-500">
                        {WEEKDAYS.map((name) => <div key={name} className="px-2 py-2">{name}</div>)}
                    </div>
                    <div className="grid grid-cols-7 gap-px overflow-hidden rounded-b-xl bg-gray-200">
                        {days.map((date) => {
                            const key = dayKey(date);
                            const items = byDay.get(key) ?? [];
                            const visible = items.length > VISIBLE_PER_DAY ? VISIBLE_PER_DAY - 1 : VISIBLE_PER_DAY;
                            return (
                                <div key={key} className={`min-h-28 min-w-0 p-1.5 ${date.getMonth() === month.getMonth() ? 'bg-white' : 'bg-gray-50'}`}>
                                    <span className={`mb-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs tabular-nums ${key === today ? 'bg-primary font-semibold text-white' : date.getMonth() === month.getMonth() ? 'text-gray-700' : 'text-gray-400'}`}>{date.getDate()}</span>
                                    <div className="space-y-1">
                                        {items.slice(0, visible).map((item) => <Entry key={item.id} item={item} onOpen={() => setOpened(item)} />)}
                                        {items.length > visible && (
                                            <button type="button" onClick={() => setOpenedDay(key)} className="w-full rounded-md px-1.5 py-1 text-left text-xs font-semibold text-primary hover:bg-brand-50">et {items.length - visible} autres</button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                <div className="px-4 md:hidden">
                    {ready && inMonth.length === 0 && <EmptyState icon={CalendarDays} title="Aucune publication ce mois-ci" />}
                    {inMonth.map((key) => (
                        <div key={key} className="border-b border-gray-200 pt-4 last:border-0">
                            <h3 className={`text-sm font-semibold ${key === today ? 'text-primary' : 'text-gray-500'}`}>{key === today ? 'Aujourd’hui' : formatDay(key)}</h3>
                            <EntryList items={byDay.get(key) ?? []} onOpen={setOpened} />
                        </div>
                    ))}
                </div>
            </section>

            {openedDay && !opened && (
                <Modal title={formatDay(openedDay)} onClose={() => setOpenedDay(null)}>
                    <EntryList items={byDay.get(openedDay) ?? []} onOpen={setOpened} />
                </Modal>
            )}
            {opened && <ScheduleDialog key={opened.id} item={opened} onClose={() => setOpened(null)} onChanged={refresh} />}
        </div>
    );
};

export default CalendarPage;
