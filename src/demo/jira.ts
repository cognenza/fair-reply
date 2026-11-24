import { asApp, route } from '@forge/api';
import { runSampleCreate, SAMPLE_LABEL, type ExistingSample, type SampleCreateResult } from './samples';
import { textToAdf } from '../workflow/validate';

interface ProjectBody {
  projectTypeKey?: string;
  issueTypes?: Array<{ id?: string; name?: string; subtask?: boolean }>;
}

/**
 * `knownKeys` are sample keys the open page already holds, from its own create or from an earlier answer.
 * They are read one by one, because a search can run before a request created seconds ago is indexed.
 */
export async function createDemoSamples(projectKey: string, knownKeys: readonly string[] = []): Promise<SampleCreateResult> {
  const project = await readProject(projectKey);
  return runSampleCreate(project.projectTypeKey, {
    loadIssueTypes: async () => project.issueTypes,
    findExisting: () => findSampleIssues(projectKey, knownKeys),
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

/** Requests in the project that carry the sample label: the label search, plus the known keys that still exist. */
async function findSampleIssues(projectKey: string, knownKeys: readonly string[]): Promise<ExistingSample[]> {
  const found = await searchLabelledSamples(projectKey);
  const seen = new Set(found.map((sample) => sample.key));
  for (const key of knownKeys) {
    if (seen.has(key)) continue;
    const sample = await readLabelledSample(projectKey, key);
    if (sample && !seen.has(sample.key)) found.push(sample);
    seen.add(key);
  }
  return found;
}

async function searchLabelledSamples(projectKey: string): Promise<ExistingSample[]> {
  const response = await asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql: `project = "${projectKey}" AND labels = "${SAMPLE_LABEL}" ORDER BY created ASC`,
      maxResults: 50,
      fields: ['summary'],
    }),
  });
  if (!response.ok) throw new Error(`Could not check existing samples (${response.status}). Nothing was created.`);
  const body = (await response.json()) as { issues?: Array<{ key?: string; fields?: { summary?: string } }> };
  const samples: ExistingSample[] = [];
  for (const issue of body.issues ?? []) {
    if (issue.key) samples.push({ key: issue.key, summary: issue.fields?.summary ?? '' });
  }
  return samples;
}

/** Null when the work item is gone, has left the project, or no longer carries the sample label. */
async function readLabelledSample(projectKey: string, issueKey: string): Promise<ExistingSample | null> {
  const response = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,labels`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Could not check existing samples (${response.status}). Nothing was created.`);
  const body = (await response.json()) as { key?: string; fields?: { summary?: string; labels?: string[] } };
  const key = body.key ?? issueKey;
  if (!key.startsWith(`${projectKey}-`)) return null;
  if (!(body.fields?.labels ?? []).includes(SAMPLE_LABEL)) return null;
  return { key, summary: body.fields?.summary ?? '' };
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
        labels: [SAMPLE_LABEL],
      },
    }),
  });
  if (!response.ok) throw new Error(`Could not create "${summary}" (${response.status}).`);
  const body = (await response.json()) as { key?: string };
  if (!body.key) throw new Error(`Could not create "${summary}".`);
  return body.key;
}
