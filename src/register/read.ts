import { searchRegisterIssues, type RegisterIssueHit } from '../jira/store';
import {
  registerEntry,
  registerJql,
  registerTable,
  type RegisterEntry,
  type RegisterFilter,
  type RegisterJqlOptions,
  type RegisterTable,
} from './model';

/** Same check the project page applies before a key goes into JQL. */
export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9]+$/;

export interface RegisterQuery extends RegisterJqlOptions {
  /** Null reads every service project on the site. */
  projectKey: string | null;
  state: RegisterFilter;
}

export type RegisterSearch = (jql: string) => Promise<{ issues: RegisterIssueHit[]; more: boolean }>;

/**
 * The one read behind the Complaints register page and the Complaints Officer at-risk list.
 * It searches the indexed `fairreply.case` property with JQL. A work item with no indexed case is not returned.
 */
export async function readRegister(
  query: RegisterQuery,
  search: RegisterSearch = searchRegisterIssues,
): Promise<{ jql: string; entries: RegisterEntry[]; more: boolean }> {
  const jql = registerJql(query.projectKey, query.state, query);
  const found = await search(jql);
  const entries: RegisterEntry[] = [];
  for (const issue of found.issues) {
    const record = issue.property;
    if (!record || typeof record.isComplaint !== 'boolean') continue;
    entries.push(registerEntry(issue.key, issue.summary, record));
  }
  return { jql, entries, more: found.more };
}

/** Rows, CSV, and the notice for a set of entries. */
export function registerView(entries: RegisterEntry[], now: Date, state: RegisterFilter, more: boolean): RegisterTable {
  const table = registerTable(entries.map((entry) => entry.source), now, state);
  return {
    ...table,
    notice: table.notice ?? (more ? 'Showing 50. More work items match. Narrow the state filter.' : null),
  };
}
