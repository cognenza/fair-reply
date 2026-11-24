import { confirmDecision, secondOpinionFromText } from './agent/opinion';
import type { FairReplyCase } from './case/types';
import { fetchIssue, readCaseProperty, readMirroredCase, postInternalComment } from './jira/store';
import { PROJECT_KEY_PATTERN, readRegister, registerView, type RegisterQuery } from './register/read';
import { internalDraftNote } from './rovo/internalNote';
import { persistCase, refreshCaseFromIssue } from './runtime';
import { AT_RISK_UNREADABLE, atRiskView, complaintStatusView, coverageView, draftView, refreshAtRiskRows } from './rovo/view';

interface ActionPayload {
  issueKey?: string;
  horizonHours?: number | string;
  decision?: string;
  reason?: string;
  context?: { jira?: { issueKey?: unknown; projectKey?: unknown } };
}

interface ActionContext {
  extension?: { issue?: { key?: string }; project?: { key?: string } };
}

function issueKeyFrom(payload: ActionPayload, context?: ActionContext): string | null {
  const fromRovo = payload.context?.jira?.issueKey;
  return payload.issueKey || (typeof fromRovo === 'string' ? fromRovo : '') || context?.extension?.issue?.key || null;
}

/**
 * The project Rovo was opened on, when it says so. Rovo sends it only on some pages.
 * Null means the at-risk list covers every service project on the site.
 */
export function projectKeyFrom(payload: ActionPayload, context?: ActionContext): string | null {
  for (const value of [payload.context?.jira?.projectKey, context?.extension?.project?.key]) {
    if (typeof value === 'string' && PROJECT_KEY_PATTERN.test(value)) return value;
  }
  for (const value of [payload.context?.jira?.issueKey, context?.extension?.issue?.key]) {
    const prefix = typeof value === 'string' ? /^([A-Z][A-Z0-9]+)-\d+$/.exec(value)?.[1] : undefined;
    if (prefix && PROJECT_KEY_PATTERN.test(prefix)) return prefix;
  }
  return null;
}

/**
 * The register filter behind the at-risk list: complaints that are not ready to close,
 * on work items that are not resolved or closed, in service projects.
 */
export const AT_RISK_FILTER: Omit<RegisterQuery, 'projectKey'> & { state: 'open' } = {
  state: 'open',
  unresolvedOnly: true,
  serviceProjectsOnly: true,
};

async function loadCase(issueKey: string): Promise<FairReplyCase | null> {
  return (await readCaseProperty(issueKey)) ?? (await readMirroredCase(issueKey));
}

/** Status and coverage re-analyse public replies the stored case has not seen yet. */
async function loadFreshCase(issueKey: string): Promise<FairReplyCase | null> {
  const record = await loadCase(issueKey);
  if (!record) return null;
  return refreshCaseFromIssue(issueKey, record);
}

export async function getComplaintStatus(payload: ActionPayload = {}, context?: ActionContext) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return { error: 'Provide an issue key.' };
  return complaintStatusView(issueKey, await loadFreshCase(issueKey));
}

/** A missing or unusable horizon stays on the 48-hour default. A number sent as text still counts. */
export function horizonHoursFrom(value: unknown): number {
  const hours = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0) return 48;
  return hours;
}

/**
 * Reads the Complaints register, the same search and the same rows as the project page,
 * then splits the open complaints into at risk (deadline inside the window) and overdue.
 * The KVS mirror is not read here.
 */
export async function listAtRisk(payload: ActionPayload = {}, context?: ActionContext) {
  const horizonHours = horizonHoursFrom(payload.horizonHours);
  const projectKey = projectKeyFrom(payload, context);
  const now = new Date();
  try {
    const read = await readRegister({ projectKey, ...AT_RISK_FILTER });
    const refreshed = await refreshAtRiskRows(read.entries, now, horizonHours, refreshCaseFromIssue);
    const table = registerView(refreshed.entries, now, AT_RISK_FILTER.state, read.more);
    return {
      ...atRiskView({ rows: table.rows, now, horizonHours, projectKey, more: read.more, stats: refreshed.stats }),
      error: null as string | null,
    };
  } catch (error) {
    return {
      ...atRiskView({ rows: [], now, horizonHours, projectKey }),
      message: AT_RISK_UNREADABLE,
      error: error instanceof Error ? error.message : 'Could not read the complaint index.',
    };
  }
}

export async function checkCoverage(payload: ActionPayload = {}, context?: ActionContext) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return { error: 'Provide an issue key.' };
  return coverageView(issueKey, await loadFreshCase(issueKey));
}

/**
 * Files the acknowledgement as an internal note.
 * Rovo asks the person to confirm before a non-GET action runs.
 * This function does not post a public comment.
 */
export async function saveInternalDraft(payload: ActionPayload = {}, context?: ActionContext) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return { posted: false, sent: false, customerReplySent: false, error: 'Provide an issue key.' };
  const record = await loadCase(issueKey);
  const note = internalDraftNote(record, issueKey);
  if (!note.ok) return { posted: false, sent: false, customerReplySent: false, error: note.error };
  await postInternalComment(issueKey, note.body);
  return { posted: true, internal: true, sent: false, customerReplySent: false, issueKey };
}

/** Returns a draft acknowledgement. Does not post a comment. */
export async function draftAck(payload: ActionPayload = {}, context?: ActionContext) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return { error: 'Provide an issue key.', sent: false };
  return draftView(issueKey, await loadCase(issueKey));
}

/** Numbered sentences and the current decision. Does not write the case. */
export async function secondOpinion(payload: ActionPayload = {}, context?: ActionContext) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return { error: 'Provide an issue key.', changed: false as const };
  const issue = await fetchIssue(issueKey);
  if (!issue) return { error: 'That work item could not be read.', changed: false as const, issueKey };
  const text = [issue.summary, issue.description].filter(Boolean).join('\n');
  return { error: null as string | null, issueKey, ...secondOpinionFromText(text) };
}

/** Confirm or dismiss with the same rules as the panel. An empty reason writes nothing. */
export async function confirmComplaint(payload: ActionPayload = {}, context?: ActionContext) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return { error: 'Provide an issue key.', changed: false };
  const record = await loadCase(issueKey);
  if (!record) return { error: 'No Fair Reply case is stored for this work item.', changed: false, issueKey };
  const outcome = confirmDecision(record, payload.decision ?? '', payload.reason ?? '', new Date().toISOString());
  if (outcome.error || !outcome.changed) return { error: outcome.error, changed: false, issueKey };
  await persistCase(issueKey, outcome.record);
  return {
    error: null as string | null,
    changed: true,
    issueKey,
    startedAt: outcome.record.startedAt,
    deadlineAt: outcome.record.deadlineAt,
    confirmation: outcome.record.confirmation,
  };
}
