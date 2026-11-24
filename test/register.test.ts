import { describe, expect, it } from 'vitest';
import type { FairReplyCase } from '../src/case/types';
import {
  formatMadrid,
  indexDeadline,
  registerJql,
  registerTable,
  withRegisterIndex,
  type RegisterSource,
} from '../src/register/model';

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
});
