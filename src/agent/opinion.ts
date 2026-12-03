import { ANALYSIS_TEXT_LIMIT, applyConfirmation } from '../case/analyse';
import type { FairReplyCase } from '../case/types';
import { detectByRules, scoreSentence } from '../detect/rules';
import { splitSentences } from '../text/sentences';

export interface SecondOpinion {
  changed: false;
  decision: {
    isComplaint: boolean;
    category: string;
    quote: string | null;
    ruleId: string | null;
  };
  sentences: Array<{ number: number; sentence: string; weight: number; ruleId: string | null }>;
}

/** Numbered sentences and the current rules decision. Never writes a case. */
export function secondOpinionFromText(fullText: string): SecondOpinion {
  const text = fullText.slice(0, ANALYSIS_TEXT_LIMIT);
  const detection = detectByRules(text);
  return {
    changed: false,
    decision: {
      isComplaint: detection.isComplaint,
      category: detection.category,
      quote: detection.quote,
      ruleId: detection.ruleId,
    },
    sentences: splitSentences(text).map((sentence, index) => {
      const score = scoreSentence(sentence, text);
      return { number: index + 1, sentence, weight: score.weight, ruleId: score.ruleId };
    }),
  };
}

export interface ConfirmOutcome {
  error: string | null;
  changed: boolean;
  record: FairReplyCase;
}

/**
 * Same rules as the panel. An empty reason writes nothing.
 * Confirm keeps startedAt. Dismiss clears the deadline.
 */
export function confirmDecision(record: FairReplyCase, decision: string, reason: string, decidedAt: string): ConfirmOutcome {
  const trimmed = reason.trim();
  if (!trimmed) return { error: 'A reason is required.', changed: false, record };
  if (decision !== 'confirm' && decision !== 'dismiss') {
    return { error: 'Decision must be confirm or dismiss.', changed: false, record };
  }
  const startedAt = record.startedAt;
  const next = applyConfirmation(record, decision === 'confirm' ? 'confirmed' : 'dismissed', trimmed, decidedAt);
  return { error: null, changed: true, record: { ...next, startedAt } };
}
