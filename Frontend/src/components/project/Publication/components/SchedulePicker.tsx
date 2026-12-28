import type { ScheduleMode, ScheduleValidation } from '../utils/schedule';

interface SchedulePickerProps {
    mode: ScheduleMode;
    onModeChange: (mode: ScheduleMode) => void;
    date: string;
    time: string;
    onDateChange: (value: string) => void;
    onTimeChange: (value: string) => void;
    minDate: string;
    validation: ScheduleValidation;
    disabled: boolean;
}

const MODES: Array<{ value: ScheduleMode; label: string }> = [
    { value: 'NOW', label: 'Maintenant' },
    { value: 'LATER', label: 'Plus tard' },
];

const SchedulePicker = ({ mode, onModeChange, date, time, onDateChange, onTimeChange, minDate, validation, disabled }: SchedulePickerProps) => (
    <section className="panel p-5 sm:p-6">
        <fieldset disabled={disabled}>
            <legend className="float-left font-semibold text-gray-900">Quand publier</legend>
            <div className="clear-both flex gap-6 pt-4">
                {MODES.map(({ value, label }) => (
                    <label key={value} className="flex cursor-pointer items-center gap-2 text-sm text-gray-800">
                        <input type="radio" name="schedule-mode" value={value} checked={mode === value} onChange={() => onModeChange(value)} className="h-4 w-4 accent-primary" />
                        {label}
                    </label>
                ))}
            </div>
            {mode === 'LATER' && (
                <div className="mt-5 grid grid-cols-2 gap-4">
                    <div>
                        <label htmlFor="schedule-date" className="field-label">Date</label>
                        <input id="schedule-date" type="date" value={date} min={minDate} onChange={(event) => onDateChange(event.target.value)} className="field" />
                    </div>
                    <div>
                        <label htmlFor="schedule-time" className="field-label">Heure</label>
                        <input id="schedule-time" type="time" value={time} onChange={(event) => onTimeChange(event.target.value)} className="field" />
                    </div>
                    {validation.error && <p className="col-span-2 text-sm text-amber-700">{validation.error}</p>}
                </div>
            )}
        </fieldset>
    </section>
);

export default SchedulePicker;
