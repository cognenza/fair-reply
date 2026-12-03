import { beforeEach, describe, expect, it, vi } from 'vitest';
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

const legacy: FairReplyCase = {
  isComplaint: false, quote: '', category: 'none', startedAt: '2026-11-24T16:08:48.000Z',
  deadlineAt: null, points: [], answered: [], confirmation: 'pending', hasPublicReply: false,
  engine: 'rules', needsHumanReview: false, remindedAt: null, ruleLabel: '',
} as unknown as FairReplyCase;

function propertyWrites(): string[] {
  return mocks.requestJira.mock.calls
    .filter(([url, init]) => String(url).includes('/properties/fairreply.case') && init?.method === 'PUT')
    .map(([url]) => String(url));
}

describe('register index backfill', () => {
  const keys = Array.from({ length: 7 }, (_, n) => `FRT-${n + 1}`);
  beforeEach(() => {
    mocks.store.clear();
    mocks.requestJira.mockReset();
    mocks.store.set(KVS_INDEX_KEY, { issueKeys: keys });
    for (const key of keys) mocks.store.set(caseStorageKey(key), legacy);
  });

  it('re-saves at most five unindexed cases per run, then the rest, then nothing', async () => {
    mocks.requestJira.mockImplementation(async () => http(200));
    await remindDueCases();
    expect(propertyWrites()).toHaveLength(5);
    await remindDueCases();
    expect(propertyWrites()).toHaveLength(7);
    await remindDueCases();
    expect(propertyWrites()).toHaveLength(7);
    for (const key of keys) expect((mocks.store.get(caseStorageKey(key)) as FairReplyCase).fairReplyState).toBe('not-complaint');
  });

  it('does not retry a work item whose property write keeps failing', async () => {
    mocks.requestJira.mockImplementation(async () => http(404));
    await remindDueCases();
    await remindDueCases();
    expect(propertyWrites()).toHaveLength(7);
  });
});
