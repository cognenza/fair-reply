import { asApp, asUser, route } from '@forge/api';
import { CallerAuthUnavailable, searchRegisterIssues, type RegisterIssueHit } from '../jira/store';

/**
 * Who may read or change what.
 *
 * Fair Reply reads and writes Jira as the app, because the stored case, the index, and internal notes need app access.
 * Before any of that, every request that names a work item is checked against the person behind the call:
 * first as that person (`asUser`), and when Forge cannot act as them, with an app-side permission check for their account id.
 * When neither check can run, the answer is no.
 */

export type IssuePermission = 'BROWSE_PROJECTS' | 'EDIT_ISSUES' | 'ADD_COMMENTS';

export type AccessDecision = 'allowed' | 'not-visible' | 'not-permitted';

/** Same words for a missing work item and a hidden one, so a key cannot be probed. */
export const NOT_VISIBLE_MESSAGE = 'That work item was not found, or you do not have permission to see it.';
export const NOT_PERMITTED_MESSAGE = 'You can see this work item, but you do not have permission to make this change. Nothing was changed.';
export const CALLER_UNKNOWN_MESSAGE = 'Fair Reply could not confirm which work items you can see, so none are listed.';

const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9:_-]{1,128}$/;

/** Account id Forge attached to the invocation. A value from a payload or a model is never used. */
export function callerAccountId(context: unknown): string | null {
  const ctx = context as { principal?: { accountId?: unknown }; accountId?: unknown } | null | undefined;
  const value = ctx?.principal?.accountId ?? ctx?.accountId;
  return typeof value === 'string' && ACCOUNT_ID_PATTERN.test(value) ? value : null;
}

function decide(wanted: readonly IssuePermission[], has: (permission: IssuePermission) => boolean): AccessDecision {
  if (!has('BROWSE_PROJECTS')) return 'not-visible';
  return wanted.every(has) ? 'allowed' : 'not-permitted';
}

/** Project permissions granted to an account, per permission, on the given issue ids. Null when the check could not run. */
async function bulkGrants(accountId: string, issueIds: number[], permissions: readonly IssuePermission[]): Promise<Map<string, Set<number>> | null> {
  if (issueIds.length === 0) return new Map();
  try {
    const response = await asApp().requestJira(route`/rest/api/3/permissions/check`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, projectPermissions: [{ issues: issueIds.slice(0, 1000), permissions }] }),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { projectPermissions?: Array<{ permission?: string; issues?: unknown[] }> };
    const grants = new Map<string, Set<number>>();
    for (const entry of body.projectPermissions ?? []) {
      if (typeof entry.permission !== 'string') continue;
      grants.set(entry.permission, new Set((entry.issues ?? []).map(Number).filter(Number.isSafeInteger)));
    }
    return grants;
  } catch {
    return null;
  }
}

async function appSideIssueCheck(issueKey: string, accountId: string | null, wanted: readonly IssuePermission[]): Promise<AccessDecision> {
  if (!accountId) return 'not-visible';
  const response = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=project`);
  if (!response.ok) return 'not-visible';
  const id = Number(((await response.json()) as { id?: unknown }).id);
  if (!Number.isSafeInteger(id)) return 'not-visible';
  const grants = await bulkGrants(accountId, [id], wanted);
  if (!grants) return 'not-visible';
  return decide(wanted, (permission) => grants.get(permission)?.has(id) === true);
}

/**
 * Can the person behind this call see the work item, and do they hold every permission in `needed`?
 * BROWSE_PROJECTS is always checked. Issue security levels apply, because Jira evaluates the permission on the work item.
 */
export async function checkIssueAccess(issueKey: string, accountId: string | null, needed: readonly IssuePermission[] = []): Promise<AccessDecision> {
  const wanted = [...new Set<IssuePermission>(['BROWSE_PROJECTS', ...needed])];
  let response: Awaited<ReturnType<ReturnType<typeof asUser>['requestJira']>> | null = null;
  try {
    response = await asUser().requestJira(route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=${wanted.join(',')}`);
  } catch {
    response = null;
  }
  if (response) {
    if (response.ok) {
      const body = (await response.json()) as { permissions?: Record<string, { havePermission?: boolean }> };
      return decide(wanted, (permission) => body.permissions?.[permission]?.havePermission === true);
    }
    if (response.status === 400 || response.status === 404) return 'not-visible';
  }
  return appSideIssueCheck(issueKey, accountId, wanted);
}

/**
 * Can the person behind this call create work items in the project? Sample requests are work items the app creates,
 * so only someone who could create them by hand may ask for them. Checked as that person first; when Forge cannot
 * act as them, with an app-side permission check for their account id, as for work items. When neither check can run, the answer is no.
 */
export async function canCreateIssuesIn(projectKey: string, accountId: string | null = null): Promise<boolean> {
  let response: Awaited<ReturnType<ReturnType<typeof asUser>['requestJira']>> | null = null;
  try {
    response = await asUser().requestJira(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=CREATE_ISSUES`);
  } catch {
    response = null;
  }
  if (response && response.status !== 401) {
    if (!response.ok) return false;
    const body = (await response.json()) as { permissions?: Record<string, { havePermission?: boolean }> };
    return body.permissions?.CREATE_ISSUES?.havePermission === true;
  }
  return appSideProjectCheck(projectKey, accountId, 'CREATE_ISSUES');
}

async function appSideProjectCheck(projectKey: string, accountId: string | null, permission: 'CREATE_ISSUES'): Promise<boolean> {
  if (!accountId) return false;
  try {
    const project = await asApp().requestJira(route`/rest/api/3/project/${projectKey}`);
    if (!project.ok) return false;
    const id = Number(((await project.json()) as { id?: unknown }).id);
    if (!Number.isSafeInteger(id)) return false;
    const response = await asApp().requestJira(route`/rest/api/3/permissions/check`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, projectPermissions: [{ projects: [id], permissions: [permission] }] }),
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { projectPermissions?: Array<{ permission?: string; projects?: unknown[] }> };
    const entry = (body.projectPermissions ?? []).find((candidate) => candidate.permission === permission);
    return (entry?.projects ?? []).map(Number).includes(id);
  } catch {
    return false;
  }
}

export type CallerSearch = (jql: string) => Promise<{ issues: RegisterIssueHit[]; more: boolean }>;

/**
 * A register search limited to what the person behind the call can browse.
 * The search runs as that person. When Forge cannot act as them, it runs as the app and every hit is filtered
 * through an app-side permission check for their account id. When that check cannot run either, it throws.
 */
export function searchAsCaller(accountId: string | null): CallerSearch {
  return async (jql) => {
    try {
      return await searchRegisterIssues(jql, 'user');
    } catch (error) {
      if (!(error instanceof CallerAuthUnavailable)) throw error;
    }
    if (!accountId) throw new Error(CALLER_UNKNOWN_MESSAGE);
    const found = await searchRegisterIssues(jql, 'app');
    const ids = found.issues.map((issue) => Number(issue.id)).filter(Number.isSafeInteger);
    const grants = await bulkGrants(accountId, ids, ['BROWSE_PROJECTS']);
    if (!grants) throw new Error(CALLER_UNKNOWN_MESSAGE);
    const visible = grants.get('BROWSE_PROJECTS') ?? new Set<number>();
    return { issues: found.issues.filter((issue) => visible.has(Number(issue.id))), more: found.more };
  };
}