import { beforeEach, describe, expect, it, vi } from 'vitest';
import { caseStorageKey, KVS_INDEX_KEY, type FairReplyCase } from '../src/case/types';

const store = new Map<string, unknown>();
let dropNextIndexWrite = false;

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (key: string) => store.get(key),
    set: async (key: string, value: unknown) => {
      if (key === KVS_INDEX_KEY && dropNextIndexWrite) {
        dropNextIndexWrite = false;
        return;
      }
      store.set(key, JSON.parse(JSON.stringify(value)));
    },
  },
}));

import { listMirroredCases, mirrorCase } from '../src/jira/store';

const record = { isComplaint: true } as FairReplyCase;

describe('KVS mirror index', () => {
  beforeEach(() => {
    store.clear();
    dropNextIndexWrite = false;
  });

  it('adds the key again when a concurrent write dropped it from the index', async () => {
    dropNextIndexWrite = true;
    await mirrorCase('ITS-1', record);
    expect(store.get(KVS_INDEX_KEY)).toEqual({ issueKeys: ['ITS-1'] });
  });

  it('lists every indexed case across batches and skips a missing record', async () => {
    const keys = Array.from({ length: 23 }, (_, n) => `ITS-${n + 1}`);
    store.set(KVS_INDEX_KEY, { issueKeys: keys });
    for (const key of keys.filter((key) => key !== 'ITS-5')) store.set(caseStorageKey(key), record);
    const rows = await listMirroredCases();
    expect(rows.map((row) => row.issueKey)).toEqual(keys.filter((key) => key !== 'ITS-5'));
  });
});
