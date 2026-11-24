import { describe, expect, it } from 'vitest';
import { planSampleCreates, runSampleCreate } from '../src/demo/samples';
import { serviceProjectPanel } from '../src/panel/model';
import { SWEEP_JQL } from '../src/workflow/intake';
import { SERVICE_PROJECT_LINE } from '../src/workflow/projectScope';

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

  it('does not create a second copy of a summary that already exists', async () => {
    const created: string[] = [];
    const first = await runSampleCreate('service_desk', {
      loadIssueTypes: async () => types,
      findSummaries: async () => [],
      createIssue: async (sample) => {
        created.push(sample.summary);
        return `ITS-${created.length}`;
      },
    });
    expect(first.created).toEqual(['ITS-1', 'ITS-2', 'ITS-3']);
    expect(first.error).toBeNull();

    const second = await runSampleCreate('service_desk', {
      loadIssueTypes: async () => types,
      findSummaries: async () => ['Duda sobre mi factura', 'Horario', 'Cambio de tarifa'],
      createIssue: async () => {
        throw new Error('should not create');
      },
    });
    expect(second.created).toEqual([]);
    expect(second.message).toMatch(/already exist/);
  });

  it('does not write a case for a non-service project', async () => {
    let writes = 0;
    const result = await runSampleCreate('software', {
      loadIssueTypes: async () => types,
      findSummaries: async () => [],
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
