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

/** Every request this page creates carries this label. It is how an earlier set is recognised. */
export const SAMPLE_LABEL = 'fair-reply-sample';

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

/** A work item in the project that already carries the sample label. */
export interface ExistingSample {
  key: string;
  summary: string;
}

export interface SamplePlan {
  error: string | null;
  toCreate: Array<(typeof DEMO_SAMPLES)[number]>;
  skipped: string[];
}

/**
 * A sample is created only when no labelled request has its summary, and never past one full set:
 * labelled requests plus new ones stay at three or fewer.
 */
export function planSampleCreates(existing: readonly ExistingSample[], issueTypeId: string | null): SamplePlan {
  if (!issueTypeId) {
    return {
      error: 'This project has no Service Request, Request, or Task issue type. Nothing was created.',
      toCreate: [],
      skipped: [],
    };
  }
  const present = new Set(existing.map((sample) => sample.summary));
  const room = Math.max(0, DEMO_SAMPLES.length - existing.length);
  return {
    error: null,
    toCreate: DEMO_SAMPLES.filter((sample) => !present.has(sample.summary)).slice(0, room),
    skipped: DEMO_SAMPLES.filter((sample) => present.has(sample.summary)).map((sample) => sample.summary),
  };
}

export interface SampleCreateResult {
  error: string | null;
  created: string[];
  skipped: string[];
  /** Keys of the labelled sample requests that were already in the project. */
  existing: string[];
  message: string;
}

function issueNumber(key: string): number {
  return Number(key.slice(key.lastIndexOf('-') + 1)) || 0;
}

export async function runSampleCreate(
  projectTypeKey: string | null | undefined,
  deps: {
    loadIssueTypes: () => Promise<IssueTypeChoice[]>;
    /** Requests in the project that carry the sample label. */
    findExisting: () => Promise<ExistingSample[]>;
    createIssue: (sample: (typeof DEMO_SAMPLES)[number], issueTypeId: string) => Promise<string>;
  },
): Promise<SampleCreateResult> {
  if (!isServiceDeskProject(projectTypeKey)) {
    return { error: SERVICE_PROJECT_LINE, created: [], skipped: [], existing: [], message: SERVICE_PROJECT_LINE };
  }
  const issueTypeId = chooseSampleIssueType(await deps.loadIssueTypes());
  const plan = planSampleCreates([], issueTypeId);
  if (!issueTypeId || plan.error) {
    const error = plan.error ?? 'This project has no Service Request, Request, or Task issue type. Nothing was created.';
    return { error, created: [], skipped: [], existing: [], message: error };
  }
  const byKey = new Map<string, ExistingSample>();
  for (const sample of await deps.findExisting()) byKey.set(sample.key, sample);
  const found = [...byKey.values()].sort((left, right) => issueNumber(left.key) - issueNumber(right.key));
  const existing = found.map((sample) => sample.key);
  const ready = planSampleCreates(found, issueTypeId);
  const created: string[] = [];
  for (const sample of ready.toCreate) {
    try {
      created.push(await deps.createIssue(sample, issueTypeId));
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Could not create the request.';
      const message = created.length === 0
        ? `${detail} Nothing was created.`
        : `Stopped after creating ${created.join(', ')}. ${detail} Nothing further was created.`;
      return { error: message, created, skipped: ready.skipped, existing, message };
    }
  }
  return { error: null, created, skipped: ready.skipped, existing, message: sampleMessage(created, existing) };
}

/** `existing` is the keys of the labelled requests found before anything was created. */
export function sampleMessage(created: string[], existing: string[]): string {
  const already = existing.length > 0 ? `Sample requests already exist: ${existing.join(', ')}.` : '';
  if (created.length === 0) return already ? `${already} Nothing was created.` : 'Nothing was created.';
  return [already, `Created ${created.join(', ')}.`].filter(Boolean).join(' ');
}
