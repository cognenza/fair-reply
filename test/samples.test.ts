import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_SAMPLES, planSampleCreates, runSampleCreate, SAMPLE_LABEL, type ExistingSample } from '../src/demo/samples';
import { serviceProjectPanel } from '../src/panel/model';
import { SWEEP_JQL } from '../src/workflow/intake';
import { SERVICE_PROJECT_LINE } from '../src/workflow/projectScope';
import { FakeJira, fakeRoute } from './support/fakeJira';

const mocks = vi.hoisted(() => ({ requestJira: vi.fn(), userRequestJira: vi.fn() }));

vi.mock('@forge/api', () => ({
  asApp: () => ({ requestJira: mocks.requestJira }),
  asUser: () => ({ requestJira: mocks.userRequestJira }),
  route: (strings: TemplateStringsArray, ...values: unknown[]) => fakeRoute(strings, ...values),
}));

vi.mock('@forge/kvs', () => ({ kvs: { get: async () => undefined, set: async () => undefined, delete: async () => undefined } }));

const types = [{ id: '10001', name: 'Task', subtask: false }];

describe('service project scope', () => {
  it('limits the sweep to service projects', () => {
    expect(SWEEP_JQL).toBe('projectType = service_desk AND created >= -1d ORDER BY created DESC');
  });

  it('uses the service-project sentence on the panel', () => {
    expect(serviceProjectPanel().statusLine).toBe(SERVICE_PROJECT_LINE);
  });
});

describe('sample requests', () => {
  it('creates nothing when the issue type is missing', () => {
    const plan = planSampleCreates([], null);
    expect(plan.toCreate).toEqual([]);
    expect(plan.error).toMatch(/Nothing was created/);
  });

  it('does not create a second copy of a sample that already exists', async () => {
    const labelled: ExistingSample[] = [];
    const first = await runSampleCreate('service_desk', {
      loadIssueTypes: async () => types,
      findExisting: async () => [],
      createIssue: async (sample) => {
        const key = `ITS-${labelled.length + 1}`;
        labelled.push({ key, summary: sample.summary });
        return key;
      },
    });
    expect(first.created).toEqual(['ITS-1', 'ITS-2', 'ITS-3']);
    expect(first.existing).toEqual([]);
    expect(first.error).toBeNull();
    expect(first.message).toBe('Created ITS-1, ITS-2, ITS-3.');

    const second = await runSampleCreate('service_desk', {
      loadIssueTypes: async () => types,
      findExisting: async () => labelled,
      createIssue: async () => {
        throw new Error('should not create');
      },
    });
    expect(second.created).toEqual([]);
    expect(second.existing).toEqual(['ITS-1', 'ITS-2', 'ITS-3']);
    expect(second.error).toBeNull();
    expect(second.message).toBe('Sample requests already exist: ITS-1, ITS-2, ITS-3. Nothing was created.');
  });

  it('finishes a set that stopped part-way, without a second copy of what is there', async () => {
    const createdSummaries: string[] = [];
    const result = await runSampleCreate('service_desk', {
      loadIssueTypes: async () => types,
      findExisting: async () => [{ key: 'ITS-4', summary: DEMO_SAMPLES[0].summary }],
      createIssue: async (sample) => {
        createdSummaries.push(sample.summary);
        return `ITS-${4 + createdSummaries.length}`;
      },
    });
    expect(createdSummaries).toEqual([DEMO_SAMPLES[1].summary, DEMO_SAMPLES[2].summary]);
    expect(result.message).toBe('Sample requests already exist: ITS-4. Created ITS-5, ITS-6.');
  });

  it('never takes a project past one set, even when a sample was renamed', async () => {
    const renamed = [
      { key: 'ITS-12', summary: 'Renamed by an agent' },
      { key: 'ITS-10', summary: DEMO_SAMPLES[0].summary },
      { key: 'ITS-11', summary: 'Another new title' },
    ];
    expect(planSampleCreates(renamed, '10001').toCreate).toEqual([]);
    const result = await runSampleCreate('service_desk', {
      loadIssueTypes: async () => types,
      findExisting: async () => renamed,
      createIssue: async () => {
        throw new Error('should not create');
      },
    });
    expect(result.created).toEqual([]);
    expect(result.message).toBe('Sample requests already exist: ITS-10, ITS-11, ITS-12. Nothing was created.');
  });

  it('does not write a case for a non-service project', async () => {
    let writes = 0;
    const result = await runSampleCreate('software', {
      loadIssueTypes: async () => types,
      findExisting: async () => [],
      createIssue: async () => {
        writes += 1;
        return 'ITS-1';
      },
    });
    expect(writes).toBe(0);
    expect(result.message).toBe(SERVICE_PROJECT_LINE);
    expect(result.created).toEqual([]);
  });
});

interface SamplesAnswer {
  error: string | null;
  created: string[];
  existing: string[];
  message: string;
}

/** One confirmed click on "Create sample requests", through the page resolver. */
async function confirmedClick(projectKey: string, knownKeys: string[] = [], projectType = 'service_desk'): Promise<SamplesAnswer> {
  const { handler } = await import('../src/register');
  const call = handler as unknown as (request: unknown) => Promise<SamplesAnswer>;
  return call({
    call: { functionKey: 'createSamples', payload: { knownKeys } },
    context: { extension: { project: { key: projectKey, type: projectType } } },
  });
}

describe('Create sample requests, clicked and confirmed more than once', () => {
  let jira: FakeJira;

  beforeEach(() => {
    jira = new FakeJira();
    jira.add({ key: 'ITS-6275', summary: 'A request that was already in the project' });
    mocks.requestJira.mockReset();
    mocks.requestJira.mockImplementation(jira.requestJira);
    mocks.userRequestJira.mockReset();
    mocks.userRequestJira.mockImplementation(jira.userRequestJira);
  });

  function labelled(): string[] {
    return [...jira.issues.values()].filter((issue) => (issue.labels ?? []).includes(SAMPLE_LABEL)).map((issue) => issue.key);
  }

  it('creates one set, then names the existing keys instead of creating a second set', async () => {
    const first = await confirmedClick('ITS');
    expect(first.error).toBeNull();
    expect(first.created).toEqual(['ITS-6276', 'ITS-6277', 'ITS-6278']);
    expect(first.message).toBe('Created ITS-6276, ITS-6277, ITS-6278.');

    // A later visit: the page holds no keys, so only the label search can find the set.
    const second = await confirmedClick('ITS');
    expect(second.created).toEqual([]);
    expect(second.existing).toEqual(['ITS-6276', 'ITS-6277', 'ITS-6278']);
    expect(second.message).toBe('Sample requests already exist: ITS-6276, ITS-6277, ITS-6278. Nothing was created.');

    const third = await confirmedClick('ITS', second.existing);
    expect(third.created).toEqual([]);
    expect(labelled()).toEqual(['ITS-6276', 'ITS-6277', 'ITS-6278']);
    expect(jira.created).toHaveLength(3);
    expect(jira.searches.every((jql) => jql === `project = "ITS" AND labels = "${SAMPLE_LABEL}" ORDER BY created ASC`)).toBe(true);
  });

  it('does not duplicate when the second click comes before search has indexed the first set', async () => {
    jira.indexNewIssues = false;
    const first = await confirmedClick('ITS');
    expect(first.created).toEqual(['ITS-6276', 'ITS-6277', 'ITS-6278']);
    expect(jira.search(`project = "ITS" AND labels = "${SAMPLE_LABEL}"`)).toEqual([]);

    const second = await confirmedClick('ITS', first.created);
    expect(second.created).toEqual([]);
    expect(second.message).toBe('Sample requests already exist: ITS-6276, ITS-6277, ITS-6278. Nothing was created.');
    expect(labelled()).toEqual(['ITS-6276', 'ITS-6277', 'ITS-6278']);
    expect(jira.created).toHaveLength(3);
  });

  it('creates a fresh set after the earlier samples were deleted', async () => {
    const first = await confirmedClick('ITS');
    for (const key of first.created) jira.issues.delete(key);
    const second = await confirmedClick('ITS', first.created);
    expect(second.created).toHaveLength(3);
    expect(second.existing).toEqual([]);
    expect(labelled()).toEqual(second.created);
  });

  it('does not count a request with the same summary and no sample label, or a key from another project', async () => {
    jira.add(
      { key: 'ITS-6270', summary: DEMO_SAMPLES[1].summary },
      { key: 'SUP-1', summary: DEMO_SAMPLES[0].summary, labels: [SAMPLE_LABEL] },
    );
    const answer = await confirmedClick('ITS', ['SUP-1', 'ITS-6270', 'not a key']);
    expect(answer.existing).toEqual([]);
    expect(answer.created).toHaveLength(3);
    expect(jira.created.every((key) => key.startsWith('ITS-'))).toBe(true);
  });

  it('creates nothing when the existing samples cannot be checked', async () => {
    jira.searchStatus = 400;
    const answer = await confirmedClick('ITS');
    expect(answer.created).toEqual([]);
    expect(answer.error).toMatch(/Could not check existing samples \(400\)\. Nothing was created\./);
    expect(jira.created).toEqual([]);
  });

  it('creates nothing in a project that is not a service project', async () => {
    const answer = await confirmedClick('DEV', [], 'software');
    expect(answer.message).toBe(SERVICE_PROJECT_LINE);
    expect(jira.created).toEqual([]);
  });
});
