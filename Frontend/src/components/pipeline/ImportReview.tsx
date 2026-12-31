/** Ce que l'import a corrigé tout seul, et ce qu'il reste à choisir. */
import { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import type { ImportCorrections, ImportFix, ImportIssue } from '../../api/pipeline';
import Button from '../Button';
import { Notice } from '../ui/Notice';
import { addAnswers, COLUMN_LABELS, describeRows, issueKey, valueLabel } from './importAnswers';

export const ImportFixes = ({ fixes, className }: { fixes: ImportFix[]; className?: string }) => (fixes.length ? (
    <Notice tone="success" className={className} title={fixes.length > 1 ? `${fixes.length} écritures corrigées automatiquement` : 'Une écriture corrigée automatiquement'}>
        <ul className="max-h-40 overflow-y-auto">
            {fixes.map(({ column, before, after, rows }) => (
                <li key={`${column}|${before}`}>{COLUMN_LABELS[column] ?? column} : « {before} » lu comme « {valueLabel(after)} » ({describeRows(rows).toLowerCase()})</li>
            ))}
        </ul>
    </Notice>
) : null);

const INPUT_TYPES = { number: 'number', text: 'text', time: 'time', datetime: 'datetime-local' } as const;

const Field = ({ id, issue, value, onChange }: { id: string; issue: ImportIssue; value: string; onChange: (value: string) => void }) => {
    if (issue.kind === 'select') {
        return (
            <select id={id} className="field" value={value} onChange={(event) => onChange(event.target.value)}>
                <option value="">Laisser de côté</option>
                {issue.options.map((option) => <option key={option} value={option}>{valueLabel(option)}</option>)}
            </select>
        );
    }
    return <input id={id} type={INPUT_TYPES[issue.kind]} min={issue.kind === 'number' ? 1 : undefined} step={issue.kind === 'number' ? 1 : undefined} className="field" value={value} onChange={(event) => onChange(event.target.value)} />;
};

interface ImportReviewProps {
    issues: ImportIssue[];
    corrections: ImportCorrections;
    /** Lignes utilisables sans rien changer. */
    validRows: number;
    busy: boolean;
    onApply: (corrections: ImportCorrections) => void;
    onSkip: () => void;
}

const ImportReview = ({ issues, corrections, validRows, busy, onApply, onSkip }: ImportReviewProps) => {
    const [answers, setAnswers] = useState<Record<string, string>>({});
    const valueOf = (issue: ImportIssue) => answers[issueKey(issue)] ?? issue.suggestion ?? '';
    const blockedRows = new Set(issues.filter(({ blocking }) => blocking).flatMap(({ rows }) => rows)).size;

    const handleSubmit = (event: FormEvent) => {
        event.preventDefault();
        onApply(addAnswers(corrections, issues, answers));
    };

    return (
        <form onSubmit={handleSubmit} className="panel">
            <div className="border-b border-gray-200 px-5 py-4">
                <h2 className="font-semibold text-gray-900">{issues.length > 1 ? `${issues.length} points à vérifier` : 'Un point à vérifier'}</h2>
                <p className="mt-1 text-sm text-gray-500">
                    {blockedRows > 0
                        ? `Sans réponse, ${blockedRows > 1 ? `${blockedRows} lignes seront ignorées` : 'une ligne sera ignorée'}. Votre fichier d’origine n’est pas modifié.`
                        : 'Votre fichier d’origine n’est pas modifié.'}
                </p>
            </div>
            <ul className="divide-y divide-gray-200">
                {issues.map((issue) => {
                    const key = issueKey(issue);
                    const id = `import-${key}`;
                    return (
                        <li key={key} className="grid gap-x-6 gap-y-3 px-5 py-4 sm:grid-cols-[1fr_16rem] sm:items-center">
                            <div className="min-w-0 text-sm">
                                <label htmlFor={id} className="font-semibold text-gray-900">{COLUMN_LABELS[issue.column] ?? issue.column}</label>
                                <p className="break-words text-gray-600">{issue.message}</p>
                                <p className="text-gray-500">{describeRows(issue.rows)}{issue.label && `, ${issue.label}`}</p>
                            </div>
                            <Field id={id} issue={issue} value={valueOf(issue)} onChange={(value) => setAnswers((previous) => ({ ...previous, [key]: value }))} />
                        </li>
                    );
                })}
            </ul>
            <div className="flex flex-wrap justify-end gap-2 border-t border-gray-200 px-5 py-4">
                {validRows > 0 && (
                    <Button type="button" variant="ghost" onClick={onSkip} disabled={busy}>
                        {blockedRows > 0 ? 'Continuer sans ces lignes' : 'Garder minuit'}
                    </Button>
                )}
                <Button type="submit" loading={busy} loadingText="Contrôle…" disabled={!issues.some((issue) => valueOf(issue).trim())}>
                    Appliquer mes choix <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
            </div>
        </form>
    );
};

export default ImportReview;
