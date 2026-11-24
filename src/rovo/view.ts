import { draftAcknowledgement } from '../case/analyse';
import type { FairReplyCase } from '../case/types';
import { pointReplyLine } from '../detect/coverage';
import { TIMEZONE } from '../legal/assumptions';
import { SHORT_DISCLAIMER } from '../legal/disclaimer';
import { confirmationHistory, panelFromCase } from '../panel/model';
import {
  formatMadrid,
  registerEntry,
  splitByDeadline,
  withRegisterIndex,
  type RegisterEntry,
  type RegisterRow,
} from '../register/model';

/** Comment reads per list call. Keeps the action inside Forge's invocation budget. */
export const AT_RISK_REFRESH_LIMIT = 8;

export const REMINDER_NOTE =
  'Reminders are internal notes. They do not send the customer reply and they do not resolve the request.';

export const PERSON_RESOLVES = 'Ready to close allows the transition. A person resolves.';

/** Where the at-risk list comes from. Complaints Officer repeats it when the list is empty. */
export const AT_RISK_SOURCE =
  'This list reads the same index as the Complaints register. A work item the register does not list is not listed here.';

export const AT_RISK_TRUNCATED = 'Only the 50 soonest deadlines were read. More open complaints match.';

export const AT_RISK_UNREADABLE = 'The Complaints register index could not be read, so no complaints are listed.';

export interface PointView {
  text: string;
  answered: boolean;
  /** Covering citation, or a checked-did-not-cover line. Null when no sentence was checked. */
  citation: string | null;
}

export function pointsView(record: FairReplyCase): PointView[] {
  return panelFromCase(record).points.map((point) => ({
    text: point.text,
    answered: point.answered,
    citation: pointReplyLine(point.answered, point.fragment),
  }));
}

export function complaintStatusView(issueKey: string, record: FairReplyCase | null) {
  if (!record) return { issueKey, found: false as const, message: 'No Fair Reply case is stored yet.' };
  const panel = panelFromCase(record);
  return {
    issueKey,
    found: true as const,
    headline: panel.headline,
    clockBadge: panel.clockBadge,
    whyClock: panel.whyClock,
    ruleLabel: record.ruleLabel,
    deadlineAt: record.deadlineAt,
    category: record.category,
    isComplaint: record.isComplaint,
    quote: record.quote,
    confirmation: record.confirmation,
    confirmationReason: record.confirmationReason ?? null,
    confirmationAt: record.confirmationAt ?? null,
    confirmationHistory: confirmationHistory(record),
    enforcementLine: panel.enforcementLine,
    gapsWarning: panel.gapsWarning,
    article137Reminder: panel.article137Reminder,
    article136Reminder: panel.article136Reminder,
    obligationLine: panel.obligationLine,
    hasPublicReply: record.hasPublicReply,
    points: pointsView(record),
    readyToClose: panel.headline === 'Ready to close',
    personResolves: PERSON_RESOLVES,
    reminderNote: REMINDER_NOTE,
    disclaimer: SHORT_DISCLAIMER,
  };
}

export interface AtRiskRefreshStats {
  refreshLimit: number;
  refreshed: number;
  skipped: number;
  deferred: number;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Refresh the register entries whose deadline is overdue or inside the window, soonest first, at most `limit`.
 * `refresh` re-reads public comments and stores the case again when they changed, so the register index follows.
 * A thrown read is a skip: that entry stays on the stored record.
 */
export async function refreshAtRiskRows(
  entries: RegisterEntry[],
  now: Date,
  horizonHours: number,
  refresh: (issueKey: string, record: FairReplyCase) => Promise<FairReplyCase>,
  limit = AT_RISK_REFRESH_LIMIT,
): Promise<{ entries: RegisterEntry[]; stats: AtRiskRefreshStats }> {
  const end = now.getTime() + horizonHours * HOUR_MS;
  const dueAt = (entry: RegisterEntry) => (entry.source.deadlineAt ? new Date(entry.source.deadlineAt).getTime() : Number.NaN);
  const due = entries
    .filter((entry) => Number.isFinite(dueAt(entry)) && dueAt(entry) <= end)
    .sort((left, right) => dueAt(left) - dueAt(right));
  const selected = new Set(due.slice(0, limit).map((entry) => entry.source.key));
  let refreshed = 0;
  let skipped = 0;
  const next: RegisterEntry[] = [];
  for (const entry of entries) {
    if (!selected.has(entry.source.key)) {
      next.push(entry);
      continue;
    }
    try {
      const record = await refresh(entry.source.key, entry.record);
      if (record === entry.record) {
        next.push(entry);
        continue;
      }
      refreshed += 1;
      next.push(registerEntry(entry.source.key, entry.source.summary, withRegisterIndex(record)));
    } catch {
      skipped += 1;
      next.push(entry);
    }
  }
  return {
    entries: next,
    stats: {
      refreshLimit: limit,
      refreshed,
      skipped,
      deferred: Math.max(0, due.length - limit),
    },
  };
}

function complaintCount(count: number): string {
  return count === 1 ? '1 open complaint' : `${count} open complaints`;
}

function hoursLabel(hours: number): string {
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

function atRiskMessage(
  scope: string,
  horizonHours: number,
  split: { atRisk: RegisterRow[]; overdue: RegisterRow[]; later: RegisterRow[] },
  nextLater: RegisterRow | null,
): string {
  const total = split.atRisk.length + split.overdue.length + split.later.length;
  if (total === 0) {
    return `No open complaints are indexed in ${scope}. Nothing is at risk and nothing is overdue. ${AT_RISK_SOURCE}`;
  }
  const lines: string[] = [];
  lines.push(
    split.atRisk.length === 0
      ? `No open complaint in ${scope} has a deadline in the next ${hoursLabel(horizonHours)}.`
      : `${complaintCount(split.atRisk.length)} in ${scope} ${split.atRisk.length === 1 ? 'has' : 'have'} a deadline in the next ${hoursLabel(horizonHours)}.`,
  );
  if (split.overdue.length > 0) {
    lines.push(
      `${complaintCount(split.overdue.length)} ${split.overdue.length === 1 ? 'is' : 'are'} already past the deadline. Overdue is a separate list, not part of at risk.`,
    );
  }
  if (split.later.length > 0) {
    const next = nextLater ? ` The next is ${nextLater.key}, due ${nextLater.deadlineMadrid} ${TIMEZONE}.` : '';
    lines.push(`${complaintCount(split.later.length)} ${split.later.length === 1 ? 'has' : 'have'} a deadline after this window.${next}`);
  }
  return lines.join(' ');
}

/**
 * The at-risk answer, built from register rows and nothing else.
 * `atRisk` is the window from now to now plus the horizon. `overdue` is every open complaint already past its deadline.
 * A row is never in both.
 */
export function atRiskView(input: {
  /** Register rows for open complaints on unresolved work items. */
  rows: RegisterRow[];
  now: Date;
  horizonHours?: number;
  /** Null when the list covers every service project. */
  projectKey?: string | null;
  /** True when the search had more matches than one page. */
  more?: boolean;
  stats?: AtRiskRefreshStats;
}) {
  const horizonHours = input.horizonHours ?? 48;
  const projectKey = input.projectKey ?? null;
  const scope = projectKey ? `project ${projectKey}` : 'the service projects on this site';
  const split = splitByDeadline(input.rows, input.now, horizonHours);
  const nextLater = split.later.find((row) => row.deadlineAt != null) ?? null;
  const windowEnd = new Date(input.now.getTime() + horizonHours * HOUR_MS).toISOString();
  return {
    scope,
    projectKey,
    horizonHours,
    timeZone: TIMEZONE,
    windowStartAt: input.now.toISOString(),
    windowEndAt: windowEnd,
    windowEndMadrid: formatMadrid(windowEnd),
    openComplaints: input.rows.length,
    atRiskCount: split.atRisk.length,
    atRisk: split.atRisk,
    overdueCount: split.overdue.length,
    overdue: split.overdue,
    laterCount: split.later.length,
    nextLater,
    message: atRiskMessage(scope, horizonHours, split, nextLater),
    notice: input.more ? AT_RISK_TRUNCATED : null,
    source: AT_RISK_SOURCE,
    refreshLimit: input.stats?.refreshLimit ?? AT_RISK_REFRESH_LIMIT,
    refreshed: input.stats?.refreshed ?? 0,
    skipped: input.stats?.skipped ?? 0,
    deferred: input.stats?.deferred ?? 0,
    reminderNote: REMINDER_NOTE,
    personResolves: PERSON_RESOLVES,
    disclaimer: SHORT_DISCLAIMER,
  };
}

export function coverageView(issueKey: string, record: FairReplyCase | null) {
  const status = complaintStatusView(issueKey, record);
  if (!status.found) return status;
  return {
    issueKey,
    found: true as const,
    headline: status.headline,
    clockBadge: status.clockBadge,
    whyClock: status.whyClock,
    ruleLabel: status.ruleLabel,
    hasPublicReply: status.hasPublicReply,
    confirmation: status.confirmation,
    confirmationReason: status.confirmationReason,
    confirmationAt: status.confirmationAt,
    confirmationHistory: status.confirmationHistory,
    enforcementLine: status.enforcementLine,
    gapsWarning: status.gapsWarning,
    article137Reminder: status.article137Reminder,
    article136Reminder: status.article136Reminder,
    obligationLine: status.obligationLine,
    readyToClose: status.readyToClose,
    points: status.points,
    personResolves: PERSON_RESOLVES,
    disclaimer: SHORT_DISCLAIMER,
  };
}

export function draftView(issueKey: string, record: FairReplyCase | null) {
  const draft = draftAcknowledgement(record, issueKey);
  const status = record ? complaintStatusView(issueKey, record) : null;
  return {
    issueKey,
    text: draft.text,
    agentNote: draft.agentNote,
    sent: false as const,
    posted: false as const,
    customerReplySent: false as const,
    reference: draft.reference,
    headline: status?.found ? status.headline : 'Not classified yet',
    clockBadge: status?.found ? status.clockBadge : null,
    ruleLabel: record?.ruleLabel ?? null,
    personResolves: PERSON_RESOLVES,
    disclaimer: SHORT_DISCLAIMER,
  };
}
