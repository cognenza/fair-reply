import type { FairReplyCase } from '../case/types';
import { unansweredPoints } from '../detect/coverage';

const HOUR_MS = 60 * 60 * 1000;

/** Which reminder a case is due for: one when the deadline is within 24 hours, one more once it has passed. */
export function reminderPhase(record: FairReplyCase, now: Date): 'soon' | 'overdue' | null {
  if (!record.isComplaint || !record.deadlineAt) return null;
  const openPoints = unansweredPoints(record.points, record.answered);
  const fullyAnswered = record.hasPublicReply && openPoints.length === 0 && record.points.length > 0;
  if (fullyAnswered) return null;
  const deadline = new Date(record.deadlineAt).getTime();
  const hoursLeft = (deadline - now.getTime()) / HOUR_MS;
  if (hoursLeft > 24) return null;
  return hoursLeft <= 0 ? 'overdue' : 'soon';
}

/**
 * At most two internal notes per deadline: one inside the last 24 hours, one when it passes.
 * Never a repeat every 20 hours: an overdue case stays quiet after its overdue note.
 */
export function shouldRemind(record: FairReplyCase, now: Date): boolean {
  const phase = reminderPhase(record, now);
  if (!phase || !record.deadlineAt) return false;
  if (!record.remindedAt) return true;
  const last = new Date(record.remindedAt).getTime();
  if (now.getTime() - last < 24 * HOUR_MS) return false;
  return phase === 'overdue' && last < new Date(record.deadlineAt).getTime();
}

/** Key stored in KVS before posting, so a failed write after the post cannot cause a repeat. */
export function reminderKey(record: FairReplyCase, phase: 'soon' | 'overdue'): string {
  return `${record.deadlineAt}|${phase}`;
}

export function reminderText(record: FairReplyCase, issueKey: string): string {
  const open = unansweredPoints(record.points, record.answered);
  const openText = open.length ? open.map((point) => `- ${point}`).join('\n') : '- No public reply yet, or no points were extracted.';
  return [
    `Fair Reply reminder for ${issueKey}.`,
    `Deadline (${record.ruleLabel}): ${record.deadlineAt}.`,
    'Still open:',
    openText,
    'This is an internal note. It does not send a reply to the customer, it does not resolve the request, and it is not legal advice. A human confirms the deadline.',
  ].join('\n');
}
