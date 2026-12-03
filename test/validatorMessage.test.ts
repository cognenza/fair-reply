import { describe, expect, it } from 'vitest';
import type { FairReplyCase } from '../src/case/types';
import { evaluateClose } from '../src/workflow/validate';

const record = {
  isComplaint: true, quote: 'q', category: 'outage', startedAt: '2026-12-03T19:18:36.000Z',
  deadlineAt: '2026-12-03T21:18:36.000Z', points: ['I demand compensation for the spoiled food.'], answered: [false],
  confirmation: 'pending', hasPublicReply: true, engine: 'rules', needsHumanReview: false, remindedAt: null, ruleLabel: 'x',
} as unknown as FairReplyCase;

describe('validator message when a public reply exists', () => {
  it('does not say that no public reply was checked when a reply is there but none of its sentences relates to the point', () => {
    const result = evaluateClose(record, [{ body: 'Please restart your router.', public: true, author: 'agent' }]);
    expect(result.result).toBe(false);
    expect(result.errorMessage).not.toContain('No public reply was checked');
    expect(result.errorMessage).toContain('No public reply sentence addresses it.');
  });

  it('still says no public reply was checked when there is none', () => {
    const result = evaluateClose(record, []);
    expect(result.errorMessage).toContain('No public reply was checked.');
  });
});
