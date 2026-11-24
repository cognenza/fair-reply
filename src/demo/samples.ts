import { isServiceDeskProject, SERVICE_PROJECT_LINE } from '../workflow/projectScope';

/** The three requests the demo guide says to create. Later steps are comments, not new tickets. */
export const DEMO_SAMPLES = [
  {
    summary: 'Duda sobre mi factura',
    description:
      'Quería comentar un cargo del recibo. Es la tercera vez que os lo digo y exijo que me devolváis los 48 €. También necesito la factura corregida.',
  },
  {
    summary: 'Horario',
    description: '¿Cuál es el horario de la oficina?',
  },
  {
    summary: 'Cambio de tarifa',
    description: 'Quiero cambiar la tarifa a la modalidad plana desde el mes que viene. La tarifa actual es correcta.',
  },
] as const;

const ISSUE_TYPE_NAMES = ['Service Request', 'Service request', '[System] Service request', 'Request', 'Task'];

export interface IssueTypeChoice {
  id: string;
  name: string;
  subtask?: boolean;
}

export function chooseSampleIssueType(types: IssueTypeChoice[]): string | null {
  const usable = types.filter((type) => !type.subtask);
  for (const name of ISSUE_TYPE_NAMES) {
    const found = usable.find((type) => type.name === name);
    if (found) return found.id;
  }
  return null;
}

export interface SamplePlan {
  error: string | null;
  toCreate: Array<(typeof DEMO_SAMPLES)[number]>;
  skipped: string[];
}

export function planSampleCreates(existingSummaries: readonly string[], issueTypeId: string | null): SamplePlan {
  if (!issueTypeId) {
    return {
      error: 'This project has no Service Request, Request, or Task issue type. Nothing was created.',
      toCreate: [],
      skipped: [],
    };
  }
  const existing = new Set(existingSummaries);
  return {
    error: null,
    toCreate: DEMO_SAMPLES.filter((sample) => !existing.has(sample.summary)),
    skipped: DEMO_SAMPLES.filter((sample) => existing.has(sample.summary)).map((sample) => sample.summary),
  };
}

export interface SampleCreateResult {
  error: string | null;
  created: string[];
  skipped: string[];
  message: string;
}

export async function runSampleCreate(
  projectTypeKey: string | null | undefined,
  deps: {
    loadIssueTypes: () => Promise<IssueTypeChoice[]>;
    findSummaries: () => Promise<string[]>;
    createIssue: (sample: (typeof DEMO_SAMPLES)[number], issueTypeId: string) => Promise<string>;
  },
): Promise<SampleCreateResult> {
  if (!isServiceDeskProject(projectTypeKey)) {
    return { error: SERVICE_PROJECT_LINE, created: [], skipped: [], message: SERVICE_PROJECT_LINE };
  }
  const issueTypeId = chooseSampleIssueType(await deps.loadIssueTypes());
  const plan = planSampleCreates([], issueTypeId);
  if (!issueTypeId || plan.error) {
    const error = plan.error ?? 'This project has no Service Request, Request, or Task issue type. Nothing was created.';
    return { error, created: [], skipped: [], message: error };
  }
  const existing = await deps.findSummaries();
  const ready = planSampleCreates(existing, issueTypeId);
  const created: string[] = [];
  for (const sample of ready.toCreate) {
    try {
      created.push(await deps.createIssue(sample, issueTypeId));
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Could not create the request.';
      const message = created.length === 0
        ? `${detail} Nothing was created.`
        : `Stopped after creating ${created.join(', ')}. ${detail} Nothing further was created.`;
      return { error: message, created, skipped: ready.skipped, message };
    }
  }
  return { error: null, created, skipped: ready.skipped, message: sampleMessage(created, ready.skipped) };
}

export function sampleMessage(created: string[], skipped: string[]): string {
  if (created.length === 0 && skipped.length === DEMO_SAMPLES.length) {
    return 'All 3 sample requests already exist. Nothing new was created.';
  }
  const parts: string[] = [];
  if (skipped.length > 0) parts.push(`Already present: ${skipped.join(', ')}.`);
  if (created.length > 0) parts.push(`Created ${created.join(', ')}.`);
  if (parts.length === 0) return 'Nothing was created.';
  return parts.join(' ');
}
