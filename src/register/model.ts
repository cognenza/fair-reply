import type { FairReplyCase } from '../case/types';
import { madridParts } from '../legal/businessDays';

export type RegisterState = 'not-complaint' | 'complaint' | 'uncovered' | 'ready';

export const REGISTER_STATES: RegisterState[] = ['not-complaint', 'complaint', 'uncovered', 'ready'];

export const REGISTER_LIMIT = 50;

export interface RegisterSource {
  key: string;
  summary: string;
  state: RegisterState;
  clockClass: string;
  deadlineAt: string | null;
}

export interface RegisterRow {
  key: string;
  summary: string;
  state: RegisterState;
  clockClass: string;
  deadlineMadrid: string;
  timeLeft: string;
  overdue: 'yes' | 'no';
  deadlineAt: string | null;
}

export interface RegisterTable {
  rows: RegisterRow[];
  notice: string | null;
  csv: string;
}

/** Complaint with open points, or with no public reply yet. */
export function registerState(record: Pick<FairReplyCase, 'isComplaint' | 'points' | 'answered' | 'hasPublicReply'>): RegisterState {
  if (!record.isComplaint) return 'not-complaint';
  const open = record.points.length === 0 || record.points.some((_, index) => !record.answered[index]) || !record.hasPublicReply;
  if (!open) return 'ready';
  if (record.points.length === 0 && record.hasPublicReply) return 'complaint';
  return 'uncovered';
}

export function clockClass(category: FairReplyCase['category']): string {
  if (category === 'billing') return 'Billing, 5 calendar days';
  if (category === 'outage') return 'Continuity, 2 clock hours';
  if (category === 'general') return 'General, 15 business days';
  return 'No complaint clock';
}

/** Documented date-time format has no fractional seconds. */
export function indexDeadline(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function withRegisterIndex(record: FairReplyCase): FairReplyCase {
  const deadline = indexDeadline(record.deadlineAt);
  const next: FairReplyCase = {
    ...record,
    fairReplyState: registerState(record),
    fairReplyIsComplaint: record.isComplaint ? 'true' : 'false',
  };
  if (deadline) next.fairReplyDeadline = deadline;
  else delete next.fairReplyDeadline;
  return next;
}

export function formatMadrid(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = madridParts(date);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

export function timeLeft(deadlineAt: string | null, now: Date): string {
  if (!deadlineAt) return '';
  const ms = new Date(deadlineAt).getTime() - now.getTime();
  if (!Number.isFinite(ms)) return '';
  if (ms < 0) return 'overdue';
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function registerJql(projectKey: string, state: RegisterState | 'all'): string {
  const project = `project = "${projectKey}"`;
  const order = 'ORDER BY fairReplyDeadline ASC';
  if (state === 'all') {
    const any = REGISTER_STATES.map((value) => `fairReplyState = "${value}"`).join(' OR ');
    return `${project} AND (${any}) ${order}`;
  }
  return `${project} AND fairReplyState = "${state}" ${order}`;
}

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function registerTable(sources: RegisterSource[], now: Date, state: RegisterState | 'all'): RegisterTable {
  const filtered = sources.filter((source) => state === 'all' || source.state === state);
  const sorted = [...filtered].sort((left, right) => {
    if (!left.deadlineAt && !right.deadlineAt) return left.key.localeCompare(right.key);
    if (!left.deadlineAt) return 1;
    if (!right.deadlineAt) return -1;
    const delta = new Date(left.deadlineAt).getTime() - new Date(right.deadlineAt).getTime();
    return delta === 0 ? left.key.localeCompare(right.key) : delta;
  });
  const more = sorted.length > REGISTER_LIMIT;
  const visible = sorted.slice(0, REGISTER_LIMIT);
  const rows: RegisterRow[] = visible.map((source) => ({
    key: source.key,
    summary: source.summary,
    state: source.state,
    clockClass: source.clockClass,
    deadlineMadrid: formatMadrid(source.deadlineAt),
    timeLeft: timeLeft(source.deadlineAt, now),
    overdue: source.deadlineAt != null && new Date(source.deadlineAt).getTime() < now.getTime() ? 'yes' : 'no',
    deadlineAt: source.deadlineAt,
  }));
  const header = ['Key', 'Summary', 'State', 'Clock class', 'Deadline Europe/Madrid', 'Time left', 'Overdue'];
  const lines = [
    header.join(','),
    ...rows.map((row) =>
      [row.key, row.summary, row.state, row.clockClass, row.deadlineMadrid, row.timeLeft, row.overdue].map(csvCell).join(','),
    ),
  ];
  return {
    rows,
    notice: more ? `Showing ${REGISTER_LIMIT} of ${sorted.length}. Narrow the state filter to see the rest.` : null,
    csv: lines.join('\n'),
  };
}
