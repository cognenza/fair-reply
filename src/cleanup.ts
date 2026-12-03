import { forgetMirroredCase } from './jira/store';
import { logInfo } from './log';
import { issueKeyOrNull } from './security/input';

/**
 * Product trigger for a deleted work item. Jira deletes the `fairreply.case` issue property with the work item;
 * this removes the KVS copy, the reminder marker, and the index entry Fair Reply kept for it.
 */
export async function handler(event: { issue?: { key?: string; id?: string } }): Promise<void> {
  const issueKey = issueKeyOrNull(event?.issue?.key);
  if (!issueKey) {
    logInfo({ stage: 'forget-exit', reason: 'missing-issue-key', issueId: event?.issue?.id ?? null });
    return;
  }
  await forgetMirroredCase(issueKey);
  logInfo({ stage: 'forget', issueKey });
}