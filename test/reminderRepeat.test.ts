import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { caseStorageKey, KVS_INDEX_KEY, type FairReplyCase } from '../src/case/types';

const mocks = vi.hoisted(() => ({ requestJira: vi.fn(), store: new Map<string, unknown>() }));

vi.mock('@forge/events', () => ({ Queue: class { push() { return Promise.resolve({}); } } }));
vi.mock('@forge/api', () => ({
  asApp: () => ({ requestJira: mocks.requestJira }),
  route: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, p, i) => a + p + (v[i] ?? ''), ''),
}));
vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k: string) => mocks.store.get(k) ?? null,
    set: async (k: string, v: unknown) => { mocks.store.set(k, v); },
  },
}));

import { remindDueCases } from '../src/schedule';

const http = (status: number) => ({ status, ok: status < 300, json: async () => ({}) });

const overdue: FairReplyCase = {
  isComplaint: true, quote: 'q', category: 'billing', startedAt: '2026-11-24T16:08:48.000Z',
  deadlineAt: '2026-11-29T16:08:48.000Z', points: ['devolváis los 48 €'], answered: [false],
  confirmation: 'pending', hasPublicReply: false, engine: 'rules', needsHumanReview: true,
  remindedAt: null, ruleLabel: 'billing',
};

function comments(): number {
  return mocks.requestJira.mock.calls.filter(([url, init]) => String(url).endsWith('/comment') && init?.method === 'POST').length;
}

describe('reminder is not repeated', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.store.clear();
    mocks.requestJira.mockReset();
    mocks.store.set(KVS_INDEX_KEY, { issueKeys: ['FRT-6'] });
    mocks.store.set(caseStorageKey('FRT-6'), overdue);
  });
  afterEach(() => vi.useRealTimers());

  async function ticks(startIso: string, count: number, stepMinutes: number): Promise<void> {
    for (let i = 0; i < count; i += 1) {
      vi.setSystemTime(new Date(new Date(startIso).getTime() + i * stepMinutes * 60000));
      await remindDueCases();
    }
  }

  it('posts one note over many five-minute runs once the deadline has passed', async () => {
    mocks.requestJira.mockImplementation(async () => http(200));
    await ticks('2026-12-02T20:00:00.000Z', 288, 5); // 24 hours of runs
    expect(comments()).toBe(1);
  });

  it('still posts only one when saving the case property fails after the comment', async () => {
    mocks.requestJira.mockImplementation(async (_u: string, init?: { method?: string }) => (init?.method === 'PUT' ? http(500) : http(200)));
    await ticks('2026-12-02T20:00:00.000Z', 288, 5);
    expect(comments()).toBe(1);
  });

  it('stays quiet in the following days for a case that was already reminded after its deadline', async () => {
    mocks.requestJira.mockImplementation(async () => http(200));
    await ticks('2026-12-02T20:00:00.000Z', 3 * 24 * 12, 5);
    expect(comments()).toBe(1);
  });
});
