import { describe, expect, it } from 'vitest';
import type { FairReplyCase } from '../src/case/types';
import {
  formatMadrid,
  hoursLeft,
  indexDeadline,
  registerJql,
  registerTable,
  splitByDeadline,
  withRegisterIndex,
  type RegisterSource,
} from '../src/register/model';
import { readRegister, registerView } from '../src/register/read';

const now = new Date('2026-11-12T09:02:00.000Z');

function source(partial: Partial<RegisterSource> & Pick<RegisterSource, 'key' | 'deadlineAt' | 'state'>): RegisterSource {
  return {
    summary: partial.summary ?? partial.key,
    clockClass: partial.clockClass ?? 'Billing, 5 calendar days',
    ...partial,
  };
}

describe('complaints register', () => {
  it('sorts by deadline, marks overdue, and formats Europe/Madrid', () => {
    const table = registerTable(
      [
        source({ key: 'ITS-2', deadlineAt: '2026-11-20T09:02:00.000Z', state: 'uncovered' }),
        source({ key: 'ITS-1', deadlineAt: '2026-11-11T09:02:00.000Z', state: 'uncovered' }),
        source({ key: 'ITS-3', deadlineAt: null, state: 'not-complaint' }),
      ],
      now,
      'all',
    );
    expect(table.rows.map((row) => row.key)).toEqual(['ITS-1', 'ITS-2', 'ITS-3']);
    expect(table.rows[0]?.deadlineMadrid).toBe('2026-11-11 10:02');
    expect(formatMadrid('2026-11-11T09:02:00.000Z')).toBe('2026-11-11 10:02');
    expect(table.rows[0]?.overdue).toBe('yes');
    expect(table.rows[1]?.overdue).toBe('no');
    expect(table.rows[2]?.overdue).toBe('no');
  });

  it('escapes commas, quotes, and newlines in the CSV', () => {
    const table = registerTable(
      [source({ key: 'ITS-9', summary: 'Say "hello", then\nstop', deadlineAt: null, state: 'ready' })],
      now,
      'all',
    );
    expect(table.csv).toContain('"Say ""hello"", then\nstop"');
  });

  it('caps the table at 50 and says when more match', () => {
    const sources = Array.from({ length: 51 }, (_, index) =>
      source({
        key: `ITS-${index + 1}`,
        deadlineAt: new Date(Date.UTC(2026, 10, 1, index)).toISOString(),
        state: 'uncovered',
      }),
    );
    const table = registerTable(sources, now, 'uncovered');
    expect(table.rows).toHaveLength(50);
    expect(table.notice).toContain('50');
    expect(table.notice).toContain('51');
  });

  it('writes string index fields and a date without milliseconds', () => {
    const record = {
      isComplaint: true,
      quote: 'Exijo que me devolváis los 48 €.',
      category: 'billing',
      startedAt: '2026-11-06T09:02:00.000Z',
      deadlineAt: '2026-11-11T09:02:00.000Z',
      points: ['Exijo que me devolváis los 48 €.'],
      answered: [false],
      confirmation: 'pending',
      hasPublicReply: false,
      engine: 'rules',
      needsHumanReview: false,
      remindedAt: null,
      ruleLabel: '5 calendar days',
    } satisfies FairReplyCase;
    const indexed = withRegisterIndex(record);
    expect(indexed.fairReplyState).toBe('uncovered');
    expect(indexed.fairReplyIsComplaint).toBe('true');
    expect(indexed.fairReplyDeadline).toBe('2026-11-11T09:02:00Z');
    expect(indexDeadline(record.deadlineAt)).toBe('2026-11-11T09:02:00Z');
    expect(registerJql('ITS', 'uncovered')).toBe('project = "ITS" AND fairReplyState = "uncovered" ORDER BY fairReplyDeadline ASC');
  });

  it('writes one JQL for the page and for the open-complaint list Complaints Officer reads', () => {
    expect(registerJql('ITS', 'all')).toBe(
      'project = "ITS" AND (fairReplyState = "not-complaint" OR fairReplyState = "complaint" OR fairReplyState = "uncovered" OR fairReplyState = "ready") ORDER BY fairReplyDeadline ASC',
    );
    expect(registerJql('ITS', 'open', { unresolvedOnly: true, serviceProjectsOnly: true })).toBe(
      'project = "ITS" AND projectType = service_desk AND (fairReplyState = "complaint" OR fairReplyState = "uncovered") AND statusCategory != Done ORDER BY fairReplyDeadline ASC',
    );
    expect(registerJql(null, 'open', { unresolvedOnly: true })).toBe(
      'projectType = service_desk AND (fairReplyState = "complaint" OR fairReplyState = "uncovered") AND statusCategory != Done ORDER BY fairReplyDeadline ASC',
    );
  });

  it('keeps only open complaints under the open filter', () => {
    const table = registerTable(
      [
        source({ key: 'ITS-1', deadlineAt: '2026-11-13T09:02:00.000Z', state: 'uncovered' }),
        source({ key: 'ITS-2', deadlineAt: '2026-11-13T10:02:00.000Z', state: 'complaint' }),
        source({ key: 'ITS-3', deadlineAt: '2026-11-13T11:02:00.000Z', state: 'ready' }),
        source({ key: 'ITS-4', deadlineAt: null, state: 'not-complaint' }),
      ],
      now,
      'open',
    );
    expect(table.rows.map((row) => row.key)).toEqual(['ITS-1', 'ITS-2']);
  });

  it('carries the hours behind the time-left cell', () => {
    const table = registerTable(
      [
        source({ key: 'ITS-1', deadlineAt: '2026-11-12T08:32:00.000Z', state: 'uncovered' }),
        source({ key: 'ITS-2', deadlineAt: '2026-11-06T09:02:00.000Z', state: 'uncovered' }),
        source({ key: 'ITS-3', deadlineAt: '2026-11-14T08:02:00.000Z', state: 'uncovered' }),
        source({ key: 'ITS-4', deadlineAt: '2026-11-15T09:02:00.000Z', state: 'uncovered' }),
        source({ key: 'ITS-5', deadlineAt: null, state: 'not-complaint' }),
      ],
      now,
      'all',
    );
    const cells = Object.fromEntries(table.rows.map((row) => [row.key, [row.timeLeft, row.hoursLeft, row.overdue]]));
    expect(cells).toEqual({
      'ITS-1': ['overdue', 0, 'yes'],
      'ITS-2': ['overdue', -144, 'yes'],
      'ITS-3': ['47h', 47, 'no'],
      'ITS-4': ['3d', 72, 'no'],
      'ITS-5': ['', null, 'no'],
    });
    expect(hoursLeft('not a date', now)).toBeNull();
  });

  it('splits rows into overdue, inside the window, and later, each row once', () => {
    const table = registerTable(
      [
        source({ key: 'ITS-1', deadlineAt: '2026-11-12T09:01:59.000Z', state: 'uncovered' }),
        source({ key: 'ITS-2', deadlineAt: '2026-11-12T09:02:00.000Z', state: 'uncovered' }),
        source({ key: 'ITS-3', deadlineAt: '2026-11-13T09:02:00.000Z', state: 'complaint' }),
        source({ key: 'ITS-4', deadlineAt: '2026-11-13T09:02:00.001Z', state: 'uncovered' }),
        source({ key: 'ITS-5', deadlineAt: null, state: 'uncovered' }),
      ],
      now,
      'open',
    );
    const split = splitByDeadline(table.rows, now, 24);
    expect(split.overdue.map((row) => row.key)).toEqual(['ITS-1']);
    expect(split.atRisk.map((row) => row.key)).toEqual(['ITS-2', 'ITS-3']);
    expect(split.later.map((row) => row.key)).toEqual(['ITS-4', 'ITS-5']);
    expect(split.overdue.length + split.atRisk.length + split.later.length).toBe(table.rows.length);
  });

  it('reads through one search and builds the same rows for any caller', async () => {
    const stored = withRegisterIndex({
      isComplaint: true,
      quote: 'Exijo que me devolváis los 48 €.',
      category: 'billing',
      startedAt: '2026-11-08T09:02:00.000Z',
      deadlineAt: '2026-11-13T09:02:00.000Z',
      points: ['Exijo que me devolváis los 48 €.'],
      answered: [false],
      confirmation: 'pending',
      hasPublicReply: false,
      engine: 'rules',
      needsHumanReview: false,
      remindedAt: null,
      ruleLabel: '5 calendar days',
    });
    const asked: string[] = [];
    const search = async (jql: string) => {
      asked.push(jql);
      return {
        more: false,
        issues: [
          { key: 'ITS-7', summary: 'Duda sobre mi factura', property: stored },
          { key: 'ITS-8', summary: 'No stored case', property: null },
        ],
      };
    };
    const read = await readRegister({ projectKey: 'ITS', state: 'uncovered' }, search);
    expect(asked).toEqual([registerJql('ITS', 'uncovered')]);
    expect(read.entries.map((entry) => entry.source.key)).toEqual(['ITS-7']);
    expect(registerView(read.entries, now, 'uncovered', false).rows).toEqual([
      {
        key: 'ITS-7',
        summary: 'Duda sobre mi factura',
        state: 'uncovered',
        clockClass: 'Billing, 5 calendar days',
        deadlineMadrid: '2026-11-13 10:02',
        timeLeft: '24h',
        overdue: 'no',
        deadlineAt: '2026-11-13T09:02:00.000Z',
        hoursLeft: 24,
      },
    ]);
    expect(registerView(read.entries, now, 'uncovered', true).notice).toMatch(/Showing 50/);
  });
});
