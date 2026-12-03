import { asApp, asUser, route } from '@forge/api';
import { FAIR_REPLY_PROPERTY_KEY, caseStorageKey, KVS_INDEX_KEY, type FairReplyCase } from '../case/types';
import { adfToText, normalizeJiraComment, type NormalizedComment } from '../workflow/validate';

export interface IssueContent {
  key: string;
  /** Numeric id as Jira returns it. Used for bulk permission checks. */
  id?: string;
  summary: string;
  description: string;
  created: string;
  projectTypeKey?: string | null;
}

interface IssueResponse {
  id?: string;
  key?: string;
    fields?: {
    summary?: string;
    description?: unknown;
    created?: string;
    project?: { projectTypeKey?: string };
  };
}

interface CommentListResponse {
  startAt?: number;
  maxResults?: number;
  total?: number;
  comments?: Array<{
    body?: unknown;
    jsdPublic?: boolean;
    author?: { accountType?: string };
    visibility?: unknown;
  }>;
}

export interface RecentIssue {
  key: string;
  hasCase: boolean;
}

/** One bounded JQL page. `hasCase` is true only when the search result includes `fairreply.case`. */
export async function findRecentIssues(jql: string, maxResults: number): Promise<RecentIssue[]> {
  const response = await asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql,
      maxResults,
      fields: ['summary'],
      properties: [FAIR_REPLY_PROPERTY_KEY],
    }),
  });
  if (!response.ok) throw new Error(`Could not search recent issues (${response.status})`);
  const body = (await response.json()) as {
    issues?: Array<{ key?: string; properties?: Record<string, unknown> | null }>;
  };
  const rows: RecentIssue[] = [];
  for (const issue of body.issues ?? []) {
    if (!issue.key) continue;
    const properties = issue.properties;
    const stored = properties && !Array.isArray(properties) ? properties[FAIR_REPLY_PROPERTY_KEY] : undefined;
    rows.push({ key: issue.key, hasCase: stored != null });
  }
  return rows;
}

export interface RegisterIssueHit {
  key: string;
  /** Numeric id as Jira returns it. Missing when the response left it out. */
  id?: string;
  summary: string;
  property: FairReplyCase | null;
}

/**
 * The person behind the call could not be represented: no user consent for this app, or no user at all.
 * Callers fall back to an app-side permission check, or refuse.
 */
export class CallerAuthUnavailable extends Error {
  constructor(status?: number) {
    super(`The request could not run as the signed-in person${status ? ` (${status})` : ''}.`);
    this.name = 'CallerAuthUnavailable';
  }
}

/**
 * One page of 50. `more` is true when the search response says another page exists.
 * `as: 'user'` runs the search as the person behind the call, so Jira returns only work items that person can browse.
 */
export async function searchRegisterIssues(jql: string, as: 'app' | 'user' = 'app'): Promise<{ issues: RegisterIssueHit[]; more: boolean }> {
  const request = {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql,
      maxResults: 50,
      fields: ['summary'],
      properties: [FAIR_REPLY_PROPERTY_KEY],
    }),
  };
  let response: Awaited<ReturnType<ReturnType<typeof asApp>['requestJira']>>;
  if (as === 'user') {
    try {
      response = await asUser().requestJira(route`/rest/api/3/search/jql`, request);
    } catch {
      throw new CallerAuthUnavailable();
    }
    if (response.status === 401) throw new CallerAuthUnavailable(response.status);
  } else {
    response = await asApp().requestJira(route`/rest/api/3/search/jql`, request);
  }
  if (!response.ok) throw new Error(`Could not search the complaints register (${response.status})`);
  const body = (await response.json()) as {
    nextPageToken?: string;
    isLast?: boolean;
    issues?: Array<{ id?: string | number; key?: string; fields?: { summary?: string }; properties?: Record<string, unknown> | null }>;
  };
  const issues: RegisterIssueHit[] = [];
  for (const issue of body.issues ?? []) {
    if (!issue.key) continue;
    const properties = issue.properties;
    const stored = properties && !Array.isArray(properties) ? properties[FAIR_REPLY_PROPERTY_KEY] : undefined;
    issues.push({
      key: issue.key,
      id: issue.id == null ? undefined : String(issue.id),
      summary: issue.fields?.summary ?? '',
      property: stored && typeof stored === 'object' ? (stored as FairReplyCase) : null,
    });
  }
  return { issues, more: Boolean(body.nextPageToken) || body.isLast === false };
}

export async function fetchIssue(issueKey: string): Promise<IssueContent | null> {
  const response = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,created,project`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Could not read ${issueKey} (${response.status})`);
  const body = (await response.json()) as IssueResponse;
  return {
    key: body.key ?? issueKey,
    id: body.id == null ? undefined : String(body.id),
    summary: body.fields?.summary ?? '',
    description: typeof body.fields?.description === 'string' ? body.fields.description : adfToText(body.fields?.description),
    created: body.fields?.created ?? new Date().toISOString(),
    projectTypeKey: body.fields?.project?.projectTypeKey ?? null,
  };
}

export async function fetchComments(issueKey: string): Promise<NormalizedComment[]> {
  const collected: NormalizedComment[] = [];
  let startAt = 0;
  const pageSize = 50;
  for (let page = 0; page < 2; page += 1) {
    const response = await asApp().requestJira(
      route`/rest/api/3/issue/${issueKey}/comment?startAt=${startAt}&maxResults=${pageSize}`,
    );
    if (!response.ok) throw new Error(`Could not read comments on ${issueKey} (${response.status})`);
    const body = (await response.json()) as CommentListResponse;
    const comments = body.comments ?? [];
    collected.push(...comments.map((comment) => normalizeJiraComment(comment)));
    const total = body.total ?? comments.length;
    startAt += comments.length;
    if (startAt >= total || comments.length === 0) break;
  }
  return collected;
}

export async function readCaseProperty(issueKey: string): Promise<FairReplyCase | null> {
  const response = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/properties/fairreply.case`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Could not read ${FAIR_REPLY_PROPERTY_KEY} (${response.status})`);
  const body = (await response.json()) as { value?: FairReplyCase };
  return body.value ?? null;
}

export async function writeCaseProperty(issueKey: string, record: FairReplyCase): Promise<void> {
  const response = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/properties/fairreply.case`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(record),
  });
  if (!response.ok) throw new Error(`Could not write ${FAIR_REPLY_PROPERTY_KEY} (${response.status})`);
}

/** Jira refuses a comment body above 32,767 characters. Notes stay well under that. */
export const INTERNAL_NOTE_MAX_LENGTH = 30_000;

export async function postInternalComment(issueKey: string, text: string): Promise<void> {
  const { textToAdf } = await import('../workflow/validate');
  if (text.length > INTERNAL_NOTE_MAX_LENGTH) text = `${text.slice(0, INTERNAL_NOTE_MAX_LENGTH)}\n[Shortened by Fair Reply.]`;
  const response = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      body: textToAdf(text),
      properties: [{ key: 'sd.public.comment', value: { internal: true } }],
    }),
  });
  if (!response.ok) throw new Error(`Could not post an internal comment on ${issueKey} (${response.status})`);
}

/** Index writes are read-modify-write, so two cases saved at once can drop a key. Re-read and add again, a few times. */
const INDEX_VERIFY_ATTEMPTS = 3;

/**
 * The KVS copy keeps what reminders and the at-risk fallback need.
 * Full public comment bodies stay only in the issue property, which Jira deletes with the work item.
 */
export function mirrorCopy(record: FairReplyCase): FairReplyCase {
  const { analysedPublicComments: _bodies, ...rest } = record;
  return rest;
}

/**
 * Retention for per-work-item KVS entries. Each save starts the year again, so an active case never expires.
 * A case untouched for a year expires on its own; the issue property stays the record of truth.
 */
export const MIRROR_TTL = { value: 365, unit: 'DAYS' } as const;

export async function mirrorCase(issueKey: string, record: FairReplyCase): Promise<void> {
  const { kvs } = await import('@forge/kvs');
  await kvs.set(caseStorageKey(issueKey), mirrorCopy(record), { ttl: MIRROR_TTL });
  for (let attempt = 0; attempt < INDEX_VERIFY_ATTEMPTS; attempt += 1) {
    const index = (await kvs.get<{ issueKeys: string[] }>(KVS_INDEX_KEY)) ?? { issueKeys: [] };
    if (index.issueKeys.includes(issueKey)) return;
    index.issueKeys.push(issueKey);
    await kvs.set(KVS_INDEX_KEY, index);
  }
}

/** Remove every KVS entry Fair Reply keeps for one work item: the case copy, the reminder marker, and its index entry. */
export async function forgetMirroredCase(issueKey: string): Promise<void> {
  const { kvs } = await import('@forge/kvs');
  await kvs.delete(caseStorageKey(issueKey));
  await kvs.delete(`fairreply-reminded-${issueKey}`);
  for (let attempt = 0; attempt < INDEX_VERIFY_ATTEMPTS; attempt += 1) {
    const index = (await kvs.get<{ issueKeys: string[] }>(KVS_INDEX_KEY)) ?? { issueKeys: [] };
    if (!index.issueKeys.includes(issueKey)) return;
    await kvs.set(KVS_INDEX_KEY, { issueKeys: index.issueKeys.filter((key) => key !== issueKey) });
  }
}

export async function readMirroredCase(issueKey: string): Promise<FairReplyCase | null> {
  const { kvs } = await import('@forge/kvs');
  return (await kvs.get<FairReplyCase>(caseStorageKey(issueKey))) ?? null;
}

/** Cases are read in small parallel batches so the five-minute run stays short as the list grows. */
const MIRROR_READ_BATCH = 10;

export async function listMirroredCases(): Promise<Array<{ issueKey: string; record: FairReplyCase }>> {
  const { kvs } = await import('@forge/kvs');
  const index = (await kvs.get<{ issueKeys: string[] }>(KVS_INDEX_KEY)) ?? { issueKeys: [] };
  const rows: Array<{ issueKey: string; record: FairReplyCase }> = [];
  for (let start = 0; start < index.issueKeys.length; start += MIRROR_READ_BATCH) {
    const batch = index.issueKeys.slice(start, start + MIRROR_READ_BATCH);
    const records = await Promise.all(batch.map((issueKey) => kvs.get<FairReplyCase>(caseStorageKey(issueKey))));
    batch.forEach((issueKey, position) => {
      const record = records[position];
      if (record) rows.push({ issueKey, record });
    });
  }
  return rows;
}
export interface ReminderState {
  keys: string[];
  lastAt: string;
}

export async function readReminderState(issueKey: string): Promise<ReminderState | null> {
  const { kvs } = await import('@forge/kvs');
  return (await kvs.get<ReminderState>(`fairreply-reminded-${issueKey}`)) ?? null;
}

export async function writeReminderState(issueKey: string, state: ReminderState): Promise<void> {
  const { kvs } = await import('@forge/kvs');
  await kvs.set(`fairreply-reminded-${issueKey}`, state, { ttl: MIRROR_TTL });
}
