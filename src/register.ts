import Resolver from '@forge/resolver';
import { createDemoSamples } from './demo/jira';
import { analyseIssueNow } from './runtime';
import type { RegisterState } from './register/model';
import { PROJECT_KEY_PATTERN, readRegister, registerView } from './register/read';
import { callerAccountId, canCreateIssuesIn, searchAsCaller } from './security/access';
import { isServiceDeskProject, SERVICE_PROJECT_LINE } from './workflow/projectScope';

const resolver = new Resolver();

/** Time the sample button may spend analysing new samples, well inside the resolver time limit. */
const SAMPLE_ANALYSIS_BUDGET_MS = 10_000;

function projectFrom(context: unknown): { key: string | null; type: string | null } {
  const project = (context as { extension?: { project?: { key?: string; type?: string } } } | undefined)?.extension?.project;
  return { key: project?.key ?? null, type: project?.type ?? null };
}

function stateFrom(payload: unknown): RegisterState | 'all' {
  const value = payload && typeof payload === 'object' && 'state' in payload ? (payload as { state?: unknown }).state : 'all';
  if (value === 'not-complaint' || value === 'complaint' || value === 'uncovered' || value === 'ready') return value;
  return 'all';
}

/** Keys this page already created or was told about. Only keys of this project are kept. */
function knownKeysFrom(payload: unknown, projectKey: string): string[] {
  const value = payload && typeof payload === 'object' && 'knownKeys' in payload ? (payload as { knownKeys?: unknown }).knownKeys : [];
  if (!Array.isArray(value)) return [];
  const keys = value.filter((key): key is string => typeof key === 'string' && key.startsWith(`${projectKey}-`) && /^\d+$/.test(key.slice(projectKey.length + 1)));
  return [...new Set(keys)].slice(0, 20);
}

resolver.define('getRegister', async ({ payload, context }) => {
  const project = projectFrom(context);
  const projectKey = project.key;
  if (project.type && !isServiceDeskProject(project.type)) {
    return { error: SERVICE_PROJECT_LINE, rows: [], notice: null, csv: '' };
  }
  if (!projectKey || !PROJECT_KEY_PATTERN.test(projectKey)) {
    return { error: 'Open this page from a project.', rows: [], notice: null, csv: '' };
  }
  const state = stateFrom(payload);
  try {
    const read = await readRegister({ projectKey, state }, searchAsCaller(callerAccountId(context)));
    const table = registerView(read.entries, new Date(), state, read.more);
    return {
      error: null as string | null,
      rows: table.rows,
      csv: table.csv,
      notice: table.notice,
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

resolver.define('createSamples', async ({ payload, context }) => {
  const project = projectFrom(context);
  if (project.type && !isServiceDeskProject(project.type)) {
    return { error: SERVICE_PROJECT_LINE, created: [], skipped: [], existing: [], message: SERVICE_PROJECT_LINE };
  }
  const projectKey = project.key;
  if (!projectKey || !PROJECT_KEY_PATTERN.test(projectKey)) {
    return { error: 'Open this page from a project. Nothing was created.', created: [], skipped: [], existing: [], message: 'Nothing was created.' };
  }
  try {
    if (!(await canCreateIssuesIn(projectKey, callerAccountId(context)))) {
      const message = 'You do not have permission to create work items in this project. Nothing was created.';
      return { error: message, created: [] as string[], skipped: [] as string[], existing: [] as string[], message };
    }
    const result = await createDemoSamples(projectKey, knownKeysFrom(payload, projectKey));
    // The product trigger ignores work items the app creates, so analyse the new samples now instead of
    // waiting for the five-minute sweep. Best effort: a sample that fails here is picked up by the sweep.
    const stopAt = Date.now() + SAMPLE_ANALYSIS_BUDGET_MS;
    for (const key of result.created) {
      if (Date.now() > stopAt) break;
      await analyseIssueNow(key).catch(() => undefined);
    }
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create the samples.';
    return { error: message, created: [] as string[], skipped: [] as string[], existing: [] as string[], message };
  }
});

export const handler = resolver.getDefinitions();
