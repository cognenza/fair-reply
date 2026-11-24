import Resolver from '@forge/resolver';
import { createDemoSamples } from './demo/jira';
import { searchRegisterIssues } from './jira/store';
import { clockClass, registerJql, registerState, registerTable, type RegisterSource, type RegisterState } from './register/model';
import { isServiceDeskProject, SERVICE_PROJECT_LINE } from './workflow/projectScope';

const resolver = new Resolver();

function projectFrom(context: unknown): { key: string | null; type: string | null } {
  const project = (context as { extension?: { project?: { key?: string; type?: string } } } | undefined)?.extension?.project;
  return { key: project?.key ?? null, type: project?.type ?? null };
}

function stateFrom(payload: unknown): RegisterState | 'all' {
  const value = payload && typeof payload === 'object' && 'state' in payload ? (payload as { state?: unknown }).state : 'all';
  if (value === 'not-complaint' || value === 'complaint' || value === 'uncovered' || value === 'ready') return value;
  return 'all';
}

resolver.define('getRegister', async ({ payload, context }) => {
  const project = projectFrom(context);
  const projectKey = project.key;
  if (project.type && !isServiceDeskProject(project.type)) {
    return { error: SERVICE_PROJECT_LINE, rows: [], notice: null, csv: '' };
  }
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

resolver.define('createSamples', async ({ context }) => {
  const project = projectFrom(context);
  if (project.type && !isServiceDeskProject(project.type)) {
    return { error: SERVICE_PROJECT_LINE, created: [], skipped: [], message: SERVICE_PROJECT_LINE };
  }
  const projectKey = project.key;
  if (!projectKey || !/^[A-Z][A-Z0-9]+$/.test(projectKey)) {
    return { error: 'Open this page from a project. Nothing was created.', created: [], skipped: [], message: 'Nothing was created.' };
  }
  try {
    return await createDemoSamples(projectKey);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create the samples.';
    return { error: message, created: [] as string[], skipped: [] as string[], message };
  }
});

export const handler = resolver.getDefinitions();
