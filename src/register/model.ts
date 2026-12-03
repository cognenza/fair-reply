import type { FairReplyCase } from '../case/types';
import { madridParts } from '../legal/businessDays';

export type RegisterState = 'not-complaint' | 'complaint' | 'uncovered' | 'ready';

export const REGISTER_STATES: RegisterState[] = ['not-complaint', 'complaint', 'uncovered', 'ready'];

/** Complaints that are not ready to close: an open point, no public reply, or no points extracted. */
export const OPEN_STATES: RegisterState[] = ['complaint', 'uncovered'];

/** One state, every state, or the open complaints. */
export type RegisterFilter = RegisterState | 'all' | 'open';

export function filterStates(filter: RegisterFilter): RegisterState[] {
  if (filter === 'all') return REGISTER_STATES;
  if (filter === 'open') return OPEN_STATES;
  return [filter];
}

export const REGISTER_LIMIT = 50;

const HOUR_MS = 3_600_000;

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
  /** Whole hours to the deadline, the number behind `timeLeft`. Negative once the deadline has passed. Null with no deadline. */
  hoursLeft: number | null;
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

export interface RegisterEntry {
  source: RegisterSource;
  /** The stored case the row was built from. */
  record: FairReplyCase;
}

/** One row source from one stored case. The register page and Complaints Officer both build rows here. */
export function registerEntry(key: string, summary: string, record: FairReplyCase): RegisterEntry {
  return {
    record,
    source: {
      key,
      summary,
      state: record.fairReplyState ?? registerState(record),
      clockClass: clockClass(record.category),
      deadlineAt: record.deadlineAt ?? null,
    },
  };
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
  const hours = Math.floor(ms / HOUR_MS);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** Same whole hours `timeLeft` prints. Rounded toward zero, so 30 minutes past the deadline is 0, not -1. */
export function hoursLeft(deadlineAt: string | null, now: Date): number | null {
  if (!deadlineAt) return null;
  const ms = new Date(deadlineAt).getTime() - now.getTime();
  if (!Number.isFinite(ms)) return null;
  const hours = Math.trunc(ms / HOUR_MS);
  return hours === 0 ? 0 : hours;
}

/** The deadline has passed. The register column and the overdue list both use this. */
export function isOverdue(deadlineAt: string | null, now: Date): boolean {
  return deadlineAt != null && new Date(deadlineAt).getTime() < now.getTime();
}

export interface RegisterJqlOptions {
  /** Adds `projectType = service_desk`. Always added when there is no project key. */
  serviceProjectsOnly?: boolean;
  /** Leaves out resolved and closed work items, which is status category Done. */
  unresolvedOnly?: boolean;
}

/** One JQL builder for the register page and for Complaints Officer. A null project key reads every service project. */
/** Same pattern as PROJECT_KEY_PATTERN in read.ts. Checked here too, because this is where a key enters JQL. */
const JQL_PROJECT_KEY = /^[A-Z][A-Z0-9]+$/;

export function registerJql(projectKey: string | null, state: RegisterFilter, options: RegisterJqlOptions = {}): string {
  if (projectKey !== null && !JQL_PROJECT_KEY.test(projectKey)) throw new Error('Invalid project key.');
  if (!['all', 'open', ...REGISTER_STATES].includes(state)) throw new Error('Invalid register state.');
  const clauses: string[] = [];
  if (projectKey) clauses.push(`project = "${projectKey}"`);
  if (!projectKey || options.serviceProjectsOnly) clauses.push('projectType = service_desk');
  const states = filterStates(state).map((value) => `fairReplyState = "${value}"`);
  clauses.push(states.length > 1 ? `(${states.join(' OR ')})` : states.join(''));
  if (options.unresolvedOnly) clauses.push('statusCategory != Done');
  return `${clauses.join(' AND ')} ORDER BY fairReplyDeadline ASC`;
}

/**
 * A spreadsheet runs a cell that starts with = + - @ tab or carriage return as a formula.
 * Such a cell gets a leading apostrophe so it opens as text (OWASP CSV injection guidance).
 */
function csvCell(raw: string): string {
  const value = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function registerTable(sources: RegisterSource[], now: Date, state: RegisterFilter): RegisterTable {
  const wanted = filterStates(state);
  const filtered = sources.filter((source) => wanted.includes(source.state));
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
    overdue: isOverdue(source.deadlineAt, now) ? 'yes' : 'no',
    deadlineAt: source.deadlineAt,
    hoursLeft: hoursLeft(source.deadlineAt, now),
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

export interface DeadlineSplit {
  /** Deadline from now to the end of the window. */
  atRisk: RegisterRow[];
  /** Deadline already passed. Never part of `atRisk`. */
  overdue: RegisterRow[];
  /** Deadline after the window, or no deadline. */
  later: RegisterRow[];
}

/**
 * Split register rows around a window of `horizonHours` from `now`.
 * Each row lands in exactly one list, in the order the register gave them.
 */
export function splitByDeadline(rows: RegisterRow[], now: Date, horizonHours: number): DeadlineSplit {
  const end = now.getTime() + horizonHours * HOUR_MS;
  const split: DeadlineSplit = { atRisk: [], overdue: [], later: [] };
  for (const row of rows) {
    const due = row.deadlineAt ? new Date(row.deadlineAt).getTime() : Number.NaN;
    if (!Number.isFinite(due)) split.later.push(row);
    else if (isOverdue(row.deadlineAt, now)) split.overdue.push(row);
    else if (due <= end) split.atRisk.push(row);
    else split.later.push(row);
  }
  return split;
}
