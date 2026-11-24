import { asApp, route } from '@forge/api';
import { DEMO_SAMPLES, runSampleCreate, type SampleCreateResult } from './samples';
import { textToAdf } from '../workflow/validate';

interface ProjectBody {
  projectTypeKey?: string;
  issueTypes?: Array<{ id?: string; name?: string; subtask?: boolean }>;
}

export async function createDemoSamples(projectKey: string): Promise<SampleCreateResult> {
  const project = await readProject(projectKey);
  return runSampleCreate(project.projectTypeKey, {
    loadIssueTypes: async () => project.issueTypes,
    findSummaries: () => findSampleSummaries(projectKey),
    createIssue: (sample, issueTypeId) => createIssue(projectKey, sample.summary, sample.description, issueTypeId),
  });
}

async function readProject(projectKey: string): Promise<{
  projectTypeKey: string | null;
  issueTypes: Array<{ id: string; name: string; subtask?: boolean }>;
}> {
  const response = await asApp().requestJira(route`/rest/api/3/project/${projectKey}`);
  if (!response.ok) throw new Error(`Could not read project ${projectKey} (${response.status}). Nothing was created.`);
  const body = (await response.json()) as ProjectBody;
  return {
    projectTypeKey: body.projectTypeKey ?? null,
    issueTypes: (body.issueTypes ?? [])
      .filter((type): type is { id: string; name: string; subtask?: boolean } => Boolean(type.id && type.name))
      .map((type) => ({ id: type.id, name: type.name, subtask: type.subtask })),
  };
}

async function findSampleSummaries(projectKey: string): Promise<string[]> {
  const clauses = DEMO_SAMPLES.map((sample) => `summary = "${sample.summary}"`).join(' OR ');
  const response = await asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql: `project = "${projectKey}" AND (${clauses})`,
      maxResults: 20,
      fields: ['summary'],
    }),
  });
  if (!response.ok) throw new Error(`Could not check existing samples (${response.status}). Nothing was created.`);
  const body = (await response.json()) as { issues?: Array<{ fields?: { summary?: string } }> };
  return (body.issues ?? []).map((issue) => issue.fields?.summary ?? '').filter(Boolean);
}

async function createIssue(projectKey: string, summary: string, description: string, issueTypeId: string): Promise<string> {
  const response = await asApp().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        summary,
        description: textToAdf(description),
        issuetype: { id: issueTypeId },
        labels: ['fair-reply-sample'],
      },
    }),
  });
  if (!response.ok) throw new Error(`Could not create "${summary}" (${response.status}).`);
  const body = (await response.json()) as { key?: string };
  if (!body.key) throw new Error(`Could not create "${summary}".`);
  return body.key;
}
