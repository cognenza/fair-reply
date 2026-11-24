import Resolver from '@forge/resolver';
import { searchRegisterIssues } from './jira/store';
import { clockClass, registerJql, registerState, registerTable, type RegisterSource, type RegisterState } from './register/model';

const resolver = new Resolver();

function projectKeyFrom(context: unknown): string | null {
  const project = (context as { extension?: { project?: { key?: string } } } | undefined)?.extension?.project;
  return project?.key ?? null;
}

function stateFrom(payload: unknown): RegisterState | 'all' {
  const value = payload && typeof payload === 'object' && 'state' in payload ? (payload as { state?: unknown }).state : 'all';
  if (value === 'not-complaint' || value === 'complaint' || value === 'uncovered' || value === 'ready') return value;
  return 'all';
}

resolver.define('getRegister', async ({ payload, context }) => {
  const projectKey = projectKeyFrom(context);
  if (!projectKey || !/^[A-Z][A-Z0-9]+$/.test(projectKey)) {
    return { error: 'Open this page from a project.', rows: [], notice: null, csv: '' };
  }
  const state = stateFrom(payload);
  try {
    const found = await searchRegisterIssues(registerJql(projectKey, state));
    const sources: RegisterSource[] = [];
    for (const issue of found.issues) {
      const record = issue.property;
      if (!record || typeof record.isComplaint !== 'boolean') continue;
      sources.push({
        key: issue.key,
        summary: issue.summary,
        state: record.fairReplyState ?? registerState(record),
        clockClass: clockClass(record.category),
        deadlineAt: record.deadlineAt ?? null,
      });
    }
    const table = registerTable(sources, new Date(), state);
    return {
      error: null as string | null,
      rows: table.rows,
      csv: table.csv,
      notice: table.notice ?? (found.more ? 'Showing 50. More work items match. Narrow the state filter.' : null),
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : 'Could not read the register.',
      rows: [],
      notice: null,
      csv: '',
    };
  }
});

export const handler = resolver.getDefinitions();
