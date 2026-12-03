import Resolver from '@forge/resolver';
import { analyseTicket, applyConfirmation } from './case/analyse';
import { fetchComments, fetchIssue, readCaseProperty } from './jira/store';
import { emptyPanel, errorPanel, panelFromCase, serviceProjectPanel, type PanelModel } from './panel/model';
import { persistCase, refreshCaseFromIssue } from './runtime';
import { callerAccountId, checkIssueAccess, NOT_PERMITTED_MESSAGE, NOT_VISIBLE_MESSAGE, type IssuePermission } from './security/access';
import { checkReason, issueKeyOrNull } from './security/input';
import { isServiceDeskProject } from './workflow/projectScope';

const resolver = new Resolver();

function issueKeyFrom(context: unknown): string | null {
  const extension = (context as { extension?: { issue?: { key?: string } } } | undefined)?.extension;
  return issueKeyOrNull(extension?.issue?.key);
}

/** Null when the person can act; otherwise the panel that says why not. */
async function refusal(issueKey: string, context: unknown, needed: IssuePermission[] = []): Promise<PanelModel | null> {
  const decision = await checkIssueAccess(issueKey, callerAccountId(context), needed);
  if (decision === 'allowed') return null;
  return errorPanel(decision === 'not-permitted' ? NOT_PERMITTED_MESSAGE : NOT_VISIBLE_MESSAGE);
}

resolver.define('getPanel', async ({ context }): Promise<PanelModel> => {
  const issueKey = issueKeyFrom(context);
  if (!issueKey) return errorPanel('This panel only opens on a work item.');
  try {
    const refused = await refusal(issueKey, context);
    if (refused) return refused;
    const issue = await fetchIssue(issueKey);
    if (issue && !isServiceDeskProject(issue.projectTypeKey)) return serviceProjectPanel();
    const stored = await readCaseProperty(issueKey);
    if (!stored) return emptyPanel();
    const record = await refreshCaseFromIssue(issueKey, stored);
    return panelFromCase(record, issueKey);
  } catch (error) {
    return errorPanel(error instanceof Error ? error.message : 'Could not load the case.');
  }
});

resolver.define('confirmComplaint', ({ payload, context }) => setConfirmation(context, 'confirmed', payload));
resolver.define('dismissComplaint', ({ payload, context }) => setConfirmation(context, 'dismissed', payload));

function reasonFrom(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || !('reason' in payload)) return '';
  return (payload as { reason?: unknown }).reason;
}

async function setConfirmation(context: unknown, decision: 'confirmed' | 'dismissed', payload: unknown): Promise<PanelModel> {
  const issueKey = issueKeyFrom(context);
  if (!issueKey) return errorPanel('This panel only opens on a work item.');
  const checked = checkReason(reasonFrom(payload));
  try {
    const refused = await refusal(issueKey, context, ['EDIT_ISSUES']);
    if (refused) return refused;
    let record = await readCaseProperty(issueKey);
    if (!checked.ok) {
      if (checked.error === 'A reason is required.') return record ? panelFromCase(record, issueKey) : emptyPanel();
      return errorPanel(checked.error);
    }
    const reason = checked.reason;
    if (!record) {
      const issue = await fetchIssue(issueKey);
      if (!issue) return errorPanel('The work item could not be read.');
      const comments = await fetchComments(issueKey);
      record = await analyseTicket({
        summary: issue.summary,
        description: issue.description,
        created: issue.created,
        customerComments: comments.filter((comment) => comment.author === 'customer').map((comment) => comment.body),
        agentPublicReplies: comments.filter((comment) => comment.public && comment.author === 'agent').map((comment) => comment.body),
        publicComments: comments.filter((comment) => comment.public).map((comment) => comment.body),
      });
    }
    const next = applyConfirmation(record, decision, reason, new Date().toISOString());
    if (next === record) return panelFromCase(record, issueKey);
    await persistCase(issueKey, next);
    return panelFromCase(next, issueKey);
  } catch (error) {
    return errorPanel(error instanceof Error ? error.message : 'Could not update the case.');
  }
}

export const handler = resolver.getDefinitions();
