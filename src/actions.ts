import { confirmDecision, secondOpinionFromText } from './agent/opinion';
import type { FairReplyCase } from './case/types';
import { fetchIssue, readCaseProperty, readMirroredCase, postInternalComment } from './jira/store';
import { PROJECT_KEY_PATTERN, readRegister, registerView, type RegisterQuery } from './register/read';
import { internalDraftNote } from './rovo/internalNote';
import { persistCase, refreshCaseFromIssue } from './runtime';
import { AT_RISK_UNREADABLE, atRiskView, complaintStatusView, coverageView, draftView, refreshAtRiskRows } from './rovo/view';
import {
  callerAccountId,
  checkIssueAccess,
  NOT_PERMITTED_MESSAGE,
  NOT_VISIBLE_MESSAGE,
  searchAsCaller,
  type IssuePermission,
} from './security/access';
import {
  checkReason,
  decisionOrNull,
  horizonHoursFrom,
  ISSUE_KEY_ERROR,
  issueKeyOrNull,
  UNTRUSTED_TEXT_NOTICE,
} from './security/input';

export { horizonHoursFrom } from './security/input';

interface ActionPayload {
  issueKey?: unknown;
  horizonHours?: unknown;
  decision?: unknown;
  reason?: unknown;
  context?: { jira?: { issueKey?: unknown; projectKey?: unknown } };
}

interface ActionContext {
  principal?: { accountId?: string };
  accountId?: string;
  extension?: { issue?: { key?: string }; project?: { key?: string } };
}

type KeyResult = { issueKey: string; error: null } | { issueKey: null; error: string };

/**
 * The work item the action is about. An `issueKey` input that is present must be a valid key.
 * Without one, the key Rovo attached for the page the person has open is used.
 */
function issueKeyFrom(payload: ActionPayload, context?: ActionContext): KeyResult {
  const input = payload.issueKey;
  if (input !== undefined && input !== null && input !== '') {
    const key = issueKeyOrNull(input);
    return key ? { issueKey: key, error: null } : { issueKey: null, error: ISSUE_KEY_ERROR };
  }
  for (const value of [payload.context?.jira?.issueKey, context?.extension?.issue?.key]) {
    const key = issueKeyOrNull(value);
    if (key) return { issueKey: key, error: null };
  }
  return { issueKey: null, error: 'Provide an issue key.' };
}

/** The key, after checking the person behind the call holds `needed` on it. Otherwise the error to return. */
async function authorisedKey(payload: ActionPayload, context: ActionContext | undefined, needed: IssuePermission[] = []): Promise<KeyResult> {
  const found = issueKeyFrom(payload, context);
  if (!found.issueKey) return found;
  const decision = await checkIssueAccess(found.issueKey, callerAccountId(context), needed);
  if (decision === 'allowed') return found;
  return { issueKey: null, error: decision === 'not-permitted' ? NOT_PERMITTED_MESSAGE : NOT_VISIBLE_MESSAGE };
}

/**
 * The project Rovo was opened on, when it says so. Rovo sends it only on some pages.
 * Null means the at-risk list covers every service project the person can browse.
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
  const { issueKey, error } = await authorisedKey(payload, context);
  if (!issueKey) return { error };
  return { ...complaintStatusView(issueKey, await loadFreshCase(issueKey)), untrustedText: UNTRUSTED_TEXT_NOTICE };
}

/**
 * Reads the Complaints register, the same search and the same rows as the project page,
 * then splits the open complaints into at risk (deadline inside the window) and overdue.
 * The search runs as the person behind the call, so it lists only work items they can browse.
 * The KVS mirror is not read here.
 */
export async function listAtRisk(payload: ActionPayload = {}, context?: ActionContext) {
  const horizonHours = horizonHoursFrom(payload.horizonHours);
  const projectKey = projectKeyFrom(payload, context);
  const now = new Date();
  try {
    const read = await readRegister({ projectKey, ...AT_RISK_FILTER }, searchAsCaller(callerAccountId(context)));
    const refreshed = await refreshAtRiskRows(read.entries, now, horizonHours, refreshCaseFromIssue);
    const table = registerView(refreshed.entries, now, AT_RISK_FILTER.state, read.more);
    return {
      ...atRiskView({ rows: table.rows, now, horizonHours, projectKey, more: read.more, stats: refreshed.stats }),
      untrustedText: UNTRUSTED_TEXT_NOTICE,
      error: null as string | null,
    };
  } catch (error) {
    return {
      ...atRiskView({ rows: [], now, horizonHours, projectKey }),
      message: AT_RISK_UNREADABLE,
      untrustedText: UNTRUSTED_TEXT_NOTICE,
      error: error instanceof Error ? error.message : 'Could not read the complaint index.',
    };
  }
}

export async function checkCoverage(payload: ActionPayload = {}, context?: ActionContext) {
  const { issueKey, error } = await authorisedKey(payload, context);
  if (!issueKey) return { error };
  return { ...coverageView(issueKey, await loadFreshCase(issueKey)), untrustedText: UNTRUSTED_TEXT_NOTICE };
}

/**
 * Files the acknowledgement as an internal note.
 * Rovo asks the person to confirm before a non-GET action runs.
 * The person must be able to see the work item and add comments to it.
 * This function does not post a public comment.
 */
export async function saveInternalDraft(payload: ActionPayload = {}, context?: ActionContext) {
  const { issueKey, error } = await authorisedKey(payload, context, ['ADD_COMMENTS']);
  if (!issueKey) return { posted: false, sent: false, customerReplySent: false, error };
  const record = await loadCase(issueKey);
  const note = internalDraftNote(record, issueKey);
  if (!note.ok) return { posted: false, sent: false, customerReplySent: false, error: note.error };
  await postInternalComment(issueKey, note.body);
  return { posted: true, internal: true, sent: false, customerReplySent: false, issueKey };
}

/** Returns a draft acknowledgement. Does not post a comment. */
export async function draftAck(payload: ActionPayload = {}, context?: ActionContext) {
  const { issueKey, error } = await authorisedKey(payload, context);
  if (!issueKey) return { error, sent: false };
  return { ...draftView(issueKey, await loadCase(issueKey)), untrustedText: UNTRUSTED_TEXT_NOTICE };
}

/** Numbered sentences and the current decision. Does not write the case. */
export async function secondOpinion(payload: ActionPayload = {}, context?: ActionContext) {
  const { issueKey, error } = await authorisedKey(payload, context);
  if (!issueKey) return { error, changed: false as const };
  const issue = await fetchIssue(issueKey);
  if (!issue) return { error: NOT_VISIBLE_MESSAGE, changed: false as const, issueKey };
  const text = [issue.summary, issue.description].filter(Boolean).join('\n');
  return { error: null as string | null, issueKey, ...secondOpinionFromText(text), untrustedText: UNTRUSTED_TEXT_NOTICE };
}

/**
 * Confirm or dismiss with the same rules as the panel. An empty or invalid input writes nothing.
 * The person must be able to see and edit the work item.
 */
export async function confirmComplaint(payload: ActionPayload = {}, context?: ActionContext) {
  const decision = decisionOrNull(payload.decision);
  const reason = checkReason(payload.reason);
  const found = issueKeyFrom(payload, context);
  if (!found.issueKey) return { error: found.error, changed: false };
  if (!reason.ok) return { error: reason.error, changed: false, issueKey: found.issueKey };
  if (!decision) return { error: 'Decision must be confirm or dismiss.', changed: false, issueKey: found.issueKey };
  const { issueKey, error } = await authorisedKey(payload, context, ['EDIT_ISSUES']);
  if (!issueKey) return { error, changed: false };
  const record = await loadCase(issueKey);
  if (!record) return { error: 'No Fair Reply case is stored for this work item.', changed: false, issueKey };
  const outcome = confirmDecision(record, decision, reason.reason, new Date().toISOString());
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