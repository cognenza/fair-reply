import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyseTicket } from '../src/case/analyse';
import { caseStorageKey, KVS_INDEX_KEY, type FairReplyCase } from '../src/case/types';
import { DEMO_SAMPLES } from '../src/demo/samples';
import { withRegisterIndex, type RegisterRow } from '../src/register/model';
import { AT_RISK_SOURCE, AT_RISK_UNREADABLE } from '../src/rovo/view';
import { FakeJira, fakeRoute } from './support/fakeJira';

const mocks = vi.hoisted(() => ({
  requestJira: vi.fn(),
  userRequestJira: vi.fn(),
  kvsGet: vi.fn(async (_key: string): Promise<unknown> => undefined),
  kvsSet: vi.fn(async (_key: string, _value: unknown) => undefined),
}));

vi.mock('@forge/api', () => ({
  asApp: () => ({ requestJira: mocks.requestJira }),
  asUser: () => ({ requestJira: mocks.userRequestJira }),
  route: (strings: TemplateStringsArray, ...values: unknown[]) => fakeRoute(strings, ...values),
}));

vi.mock('@forge/kvs', () => ({
  kvs: { get: mocks.kvsGet, set: mocks.kvsSet },
}));

/** 19:58 in Europe/Madrid on the day the mismatch was seen. */
const NOW = new Date('2026-11-24T18:58:00.000Z');
const HOUR = 60 * 60 * 1000;

function at(offsetMs: number): string {
  return new Date(NOW.getTime() + offsetMs).toISOString();
}

/** A stored complaint with one open point and no public reply, indexed as the app stores it today. */
function openComplaint(deadlineAt: string | null, overrides: Partial<FairReplyCase> = {}): FairReplyCase {
  return withRegisterIndex({
    isComplaint: true,
    quote: 'Exijo que me devolváis los 48 €.',
    category: 'billing',
    startedAt: '2026-11-13T09:02:00.000Z',
    deadlineAt,
    points: ['Exijo que me devolváis los 48 €.'],
    answered: [false],
    confirmation: 'pending',
    hasPublicReply: false,
    analysedPublicComments: [],
    engine: 'rules',
    needsHumanReview: false,
    remindedAt: null,
    ruleLabel: '5 calendar days',
    ...overrides,
  });
}

/** The same case as it was stored before the register index fields existed. */
function withoutIndex(record: FairReplyCase): FairReplyCase {
  const { fairReplyState: _state, fairReplyDeadline: _deadline, fairReplyIsComplaint: _flag, ...rest } = record;
  return rest;
}

interface RegisterPage {
  error: string | null;
  rows: RegisterRow[];
  notice: string | null;
  csv: string;
}

/** The Complaints register project page, through its resolver. */
async function registerPage(projectKey: string, state = 'all', projectType = 'service_desk'): Promise<RegisterPage> {
  const { handler } = await import('../src/register');
  const call = handler as unknown as (request: unknown) => Promise<RegisterPage>;
  return call({
    call: { functionKey: 'getRegister', payload: { state } },
    context: { extension: { project: { key: projectKey, type: projectType } } },
  });
}

/** The Rovo action and MCP tool `list-at-risk-complaints`, as Rovo calls it on a page of that project. */
async function askRovo(projectKey: string | null, horizonHours?: number | string) {
  const { listAtRisk } = await import('../src/actions');
  return listAtRisk({
    ...(horizonHours === undefined ? {} : { horizonHours }),
    ...(projectKey ? { context: { jira: { projectKey } } } : {}),
  });
}

function keys(rows: Array<{ key: string }>): string[] {
  return rows.map((row) => row.key);
}

let jira: FakeJira;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  jira = new FakeJira();
  mocks.requestJira.mockReset();
  mocks.requestJira.mockImplementation(jira.requestJira);
  mocks.userRequestJira.mockReset();
  mocks.userRequestJira.mockImplementation(jira.userRequestJira);
  mocks.kvsGet.mockReset();
  mocks.kvsGet.mockResolvedValue(undefined);
  mocks.kvsSet.mockReset();
  mocks.kvsSet.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('one source for the Complaints register and the Rovo at-risk list', () => {
  it('replays the live report: cases only the KVS mirror knows are not listed, and both agree', async () => {
    const [billingSample, hoursSample, tariffSample] = DEMO_SAMPLES;
    const created = '2026-11-24T18:29:00.000Z';
    const billing = withRegisterIndex(await analyseTicket({ ...billingSample, created }));
    expect(billing.deadlineAt).toBe('2026-11-29T18:29:00.000Z');
    jira.add(
      { key: 'ITS-6276', summary: billingSample.summary, property: billing },
      { key: 'ITS-6277', summary: hoursSample.summary, property: withRegisterIndex(await analyseTicket({ ...hoursSample, created })) },
      { key: 'ITS-6278', summary: tariffSample.summary, property: withRegisterIndex(await analyseTicket({ ...tariffSample, created })) },
    );
    // Seven complaints stored before the register index existed: past their deadline and still in the KVS mirror.
    const legacyKeys = [6268, 6269, 6270, 6271, 6272, 6273, 6274].map((number) => `ITS-${number}`);
    const mirror = new Map<string, unknown>([[KVS_INDEX_KEY, { issueKeys: legacyKeys }]]);
    for (const key of legacyKeys) {
      const legacy = withoutIndex(openComplaint('2026-11-18T09:02:00.000Z'));
      jira.add({ key, summary: `Old complaint ${key}`, property: legacy });
      mirror.set(caseStorageKey(key), legacy);
    }
    mocks.kvsGet.mockImplementation(async (key: string) => mirror.get(key));

    const page = await registerPage('ITS');
    expect(keys(page.rows)).toEqual(['ITS-6276', 'ITS-6277', 'ITS-6278']);

    const answer = await askRovo('ITS');
    expect(answer.error).toBeNull();
    expect(answer.horizonHours).toBe(48);
    expect(answer.atRisk).toEqual([]);
    expect(answer.overdue).toEqual([]);
    expect(answer.laterCount).toBe(1);
    expect(answer.nextLater).toEqual(page.rows[0]);
    expect(answer.message).toContain('No open complaint in project ITS has a deadline in the next 48 hours.');
    expect(answer.message).toContain('The next is ITS-6276, due 2026-11-29 19:29 Europe/Madrid.');
    for (const key of legacyKeys) expect(JSON.stringify(answer)).not.toContain(key);
    expect(mocks.kvsGet).not.toHaveBeenCalled();

    // A window that reaches the deadline lists the row exactly as the register shows it.
    const week = await askRovo('ITS', 168);
    expect(week.atRisk).toEqual([page.rows[0]]);
    expect(week.overdue).toEqual([]);

    // Once the old cases are stored again with the index, the register lists them and Rovo calls them overdue.
    for (const key of legacyKeys) {
      const issue = jira.issues.get(key)!;
      issue.property = withRegisterIndex(issue.property!);
    }
    const pageAfter = await registerPage('ITS', 'uncovered');
    const answerAfter = await askRovo('ITS');
    expect(keys(pageAfter.rows)).toEqual([...legacyKeys, 'ITS-6276']);
    expect(keys(answerAfter.overdue)).toEqual(legacyKeys);
    expect(answerAfter.overdue).toEqual(pageAfter.rows.slice(0, legacyKeys.length));
    expect(answerAfter.atRisk).toEqual([]);
    expect(answerAfter.nextLater).toEqual(pageAfter.rows[legacyKeys.length]);
  });

  it('returns every open register row and nothing else, with the same cells', async () => {
    jira.add(
      { key: 'ITS-1', summary: 'Six days late', property: openComplaint(at(-144 * HOUR)) },
      { key: 'ITS-2', summary: 'Due in an hour', property: openComplaint(at(HOUR), { category: 'outage' }) },
      { key: 'ITS-3', summary: 'Due in three days', property: openComplaint(at(72 * HOUR), { category: 'general' }) },
      { key: 'ITS-4', summary: 'Reply posted, no points', property: openComplaint(at(30 * HOUR), { points: [], answered: [], hasPublicReply: true }) },
      { key: 'ITS-5', summary: 'Horario', property: withRegisterIndex({ ...openComplaint(null), isComplaint: false, category: 'none' }) },
      { key: 'ITS-6', summary: 'Covered', property: openComplaint(at(2 * HOUR), { answered: [true], hasPublicReply: true }) },
    );
    const uncovered = await registerPage('ITS', 'uncovered');
    const complaint = await registerPage('ITS', 'complaint');
    const registerRows = new Map([...uncovered.rows, ...complaint.rows].map((row) => [row.key, row]));
    expect([...registerRows.keys()].sort()).toEqual(['ITS-1', 'ITS-2', 'ITS-3', 'ITS-4']);

    const answer = await askRovo('ITS', 72);
    const listed = [...answer.overdue, ...answer.atRisk];
    expect(keys(listed).sort()).toEqual([...registerRows.keys()].sort());
    for (const row of listed) expect(row).toEqual(registerRows.get(row.key));
    expect(answer.laterCount).toBe(0);
    expect(answer.openComplaints).toBe(4);

    const row = answer.atRisk.find((item) => item.key === 'ITS-2');
    expect(row).toEqual({
      key: 'ITS-2',
      summary: 'Due in an hour',
      state: 'uncovered',
      clockClass: 'Continuity, 2 clock hours',
      deadlineAt: at(HOUR),
      deadlineMadrid: '2026-11-24 20:58',
      timeLeft: '1h',
      hoursLeft: 1,
      overdue: 'no',
    });
    expect(answer.timeZone).toBe('Europe/Madrid');
  });

  it('keeps to the project Rovo is opened on, and covers every service project when Rovo names none', async () => {
    jira.projectTypes.set('DEV', 'software');
    jira.add(
      { key: 'ITS-1', summary: 'Billing', property: openComplaint(at(HOUR)) },
      { key: 'SUP-3', summary: 'Outage', property: openComplaint(at(2 * HOUR)) },
      { key: 'DEV-9', summary: 'Stored before the service-project limit', property: openComplaint(at(3 * HOUR)) },
    );
    const its = await askRovo('ITS');
    expect(keys(its.atRisk)).toEqual(['ITS-1']);
    expect(its.scope).toBe('project ITS');

    const { listAtRisk } = await import('../src/actions');
    const fromIssue = await listAtRisk({ context: { jira: { issueKey: 'SUP-3' } } });
    expect(keys(fromIssue.atRisk)).toEqual(['SUP-3']);
    expect(fromIssue.projectKey).toBe('SUP');

    const everywhere = await askRovo(null);
    expect(keys(everywhere.atRisk)).toEqual(['ITS-1', 'SUP-3']);
    expect(everywhere.projectKey).toBeNull();
    expect(everywhere.scope).toBe('the service projects on this site');

    // The register page refuses a software project, so Rovo lists nothing for it either.
    expect((await registerPage('DEV', 'all', 'software')).rows).toEqual([]);
    expect((await askRovo('DEV')).openComplaints).toBe(0);
  });
});

describe('the at-risk window', () => {
  beforeEach(() => {
    jira.add(
      { key: 'ITS-1', summary: 'Six days late', property: openComplaint(at(-144 * HOUR)) },
      { key: 'ITS-2', summary: 'An hour late', property: openComplaint(at(-HOUR)) },
      { key: 'ITS-3', summary: 'Due in an hour', property: openComplaint(at(HOUR)) },
      { key: 'ITS-4', summary: 'Due in exactly 48 hours', property: openComplaint(at(48 * HOUR)) },
      { key: 'ITS-5', summary: 'Due a minute after 48 hours', property: openComplaint(at(48 * HOUR + 60_000)) },
    );
  });

  it('lists a deadline inside the next 48 hours as at risk and a passed deadline as overdue, never both', async () => {
    const answer = await askRovo('ITS');
    expect(answer.horizonHours).toBe(48);
    expect(keys(answer.atRisk)).toEqual(['ITS-3', 'ITS-4']);
    expect(keys(answer.overdue)).toEqual(['ITS-1', 'ITS-2']);
    expect(answer.atRiskCount).toBe(2);
    expect(answer.overdueCount).toBe(2);
    expect(answer.laterCount).toBe(1);
    expect(answer.nextLater?.key).toBe('ITS-5');
    expect(answer.windowStartAt).toBe(NOW.toISOString());
    expect(answer.windowEndAt).toBe(at(48 * HOUR));
    expect(answer.windowEndMadrid).toBe('2026-11-26 19:58');

    for (const row of answer.atRisk) {
      expect(row.overdue).toBe('no');
      expect(row.hoursLeft).toBeGreaterThanOrEqual(0);
      expect(row.hoursLeft).toBeLessThanOrEqual(48);
      expect(new Date(row.deadlineAt!).getTime()).toBeGreaterThan(NOW.getTime());
    }
    for (const row of answer.overdue) {
      expect(row.overdue).toBe('yes');
      expect(row.timeLeft).toBe('overdue');
      expect(new Date(row.deadlineAt!).getTime()).toBeLessThan(NOW.getTime());
    }
    expect(answer.overdue.map((row) => row.hoursLeft)).toEqual([-144, -1]);
    expect(answer.message).toContain('2 open complaints in project ITS have a deadline in the next 48 hours.');
    expect(answer.message).toContain('2 open complaints are already past the deadline. Overdue is a separate list, not part of at risk.');
  });

  it('uses the window that was asked for', async () => {
    expect(keys((await askRovo('ITS', 1)).atRisk)).toEqual(['ITS-3']);
    expect((await askRovo('ITS', 1)).laterCount).toBe(2);
    expect(keys((await askRovo('ITS', 49)).atRisk)).toEqual(['ITS-3', 'ITS-4', 'ITS-5']);
    expect(keys((await askRovo('ITS', '72')).atRisk)).toEqual(['ITS-3', 'ITS-4', 'ITS-5']);
    for (const unusable of [0, -4, Number.NaN, 'soon']) {
      const answer = await askRovo('ITS', unusable);
      expect(answer.horizonHours).toBe(48);
      expect(keys(answer.atRisk)).toEqual(['ITS-3', 'ITS-4']);
    }
    // The window never changes the overdue list.
    expect(keys((await askRovo('ITS', 1)).overdue)).toEqual(['ITS-1', 'ITS-2']);
    expect(keys((await askRovo('ITS', 500)).overdue)).toEqual(['ITS-1', 'ITS-2']);
  });

  it('leaves out resolved or closed work items, requests that are not complaints, and complaints ready to close', async () => {
    jira.add(
      { key: 'ITS-10', summary: 'Resolved while uncovered', statusCategory: 'done', property: openComplaint(at(2 * HOUR)) },
      { key: 'ITS-11', summary: 'Closed and overdue', statusCategory: 'done', property: openComplaint(at(-5 * HOUR)) },
      { key: 'ITS-12', summary: 'Horario', property: withRegisterIndex({ ...openComplaint(null), isComplaint: false, category: 'none' }) },
      { key: 'ITS-13', summary: 'Dismissed by a person', property: withRegisterIndex({ ...openComplaint(null), isComplaint: false, confirmation: 'dismissed' }) },
      { key: 'ITS-14', summary: 'Every point covered', property: openComplaint(at(3 * HOUR), { answered: [true], hasPublicReply: true }) },
      { key: 'ITS-15', summary: 'In progress and due soon', statusCategory: 'indeterminate', property: openComplaint(at(4 * HOUR)) },
    );
    const answer = await askRovo('ITS');
    expect(keys(answer.atRisk)).toEqual(['ITS-3', 'ITS-15', 'ITS-4']);
    expect(keys(answer.overdue)).toEqual(['ITS-1', 'ITS-2']);
    const everything = JSON.stringify(answer);
    for (const key of ['ITS-10', 'ITS-11', 'ITS-12', 'ITS-13', 'ITS-14']) expect(everything).not.toContain(key);
  });
});

describe('what the at-risk list says when there is little or nothing to list', () => {
  it('says plainly that nothing is indexed', async () => {
    const answer = await askRovo('ITS');
    expect(answer.error).toBeNull();
    expect(answer.atRisk).toEqual([]);
    expect(answer.overdue).toEqual([]);
    expect(answer.nextLater).toBeNull();
    expect(answer.openComplaints).toBe(0);
    expect(answer.message).toBe(`No open complaints are indexed in project ITS. Nothing is at risk and nothing is overdue. ${AT_RISK_SOURCE}`);
  });

  it('lists nothing and gives the error when the register cannot be read', async () => {
    jira.add({ key: 'ITS-1', summary: 'Due in an hour', property: openComplaint(at(HOUR)) });
    jira.searchStatus = 400;
    const answer = await askRovo('ITS');
    expect(answer.error).toMatch(/Could not search the complaints register \(400\)/);
    expect(answer.message).toBe(AT_RISK_UNREADABLE);
    expect(answer.atRisk).toEqual([]);
    expect(answer.overdue).toEqual([]);
  });

  it('says when one page of the register was not enough', async () => {
    for (let number = 1; number <= 51; number += 1) {
      jira.add({ key: `ITS-${number}`, summary: `Complaint ${number}`, property: openComplaint(at(number * 60_000)) });
    }
    const answer = await askRovo('ITS');
    expect(answer.atRiskCount).toBe(50);
    expect(answer.notice).toMatch(/Only the 50 soonest deadlines were read/);
    expect((await registerPage('ITS', 'uncovered')).notice).toMatch(/Showing 50/);
  });
});

describe('a public reply the stored case has not seen', () => {
  it('is analysed, stored for the register, and the complaint leaves the list', async () => {
    const [billingSample] = DEMO_SAMPLES;
    const created = at(-4 * 24 * HOUR);
    const stored = withRegisterIndex(await analyseTicket({ ...billingSample, created }));
    expect(stored.fairReplyState).toBe('uncovered');
    jira.add({
      key: 'ITS-20',
      summary: billingSample.summary,
      description: billingSample.description,
      created,
      property: stored,
      comments: [
        { body: 'Hemos abonado los 48 € del recibo duplicado de marzo.' },
        { body: 'Adjuntamos la factura corregida.' },
      ],
    });
    jira.add({ key: 'ITS-21', summary: 'Still open', property: openComplaint(at(3 * HOUR)) });
    expect(keys((await registerPage('ITS', 'uncovered')).rows)).toEqual(['ITS-21', 'ITS-20']);

    const answer = await askRovo('ITS');
    expect(keys(answer.atRisk)).toEqual(['ITS-21']);
    expect(answer.refreshed).toBe(1);
    expect(jira.propertyWrites).toEqual(['ITS-20']);
    expect(jira.internalNotes).toEqual([]);

    // The refreshed case was written back, so the register now shows the same thing.
    expect(keys((await registerPage('ITS', 'uncovered')).rows)).toEqual(['ITS-21']);
    expect(keys((await registerPage('ITS', 'ready')).rows)).toEqual(['ITS-20']);
  });
});
