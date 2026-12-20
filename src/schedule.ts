import { findRecentIssues, listMirroredCases, mirrorCase, postInternalComment, readCaseProperty, readMirroredCase, readReminderState, writeReminderState } from './jira/store';
import type { FairReplyCase } from './case/types';
import { logInfo } from './log';
import { withRegisterIndex } from './register/model';
import { analyseIssueNow, persistCase } from './runtime';
import { SWEEP_ANALYSE_LIMIT, SWEEP_JQL, SWEEP_PAGE_SIZE } from './workflow/intake';
import { reminderKey, reminderPhase, reminderText, shouldRemind } from './workflow/remind';

/**
 * Hourly sweep, the Forge scheduledTrigger interval declared in the manifest.
 * First backfills recent work items that never received a case, then posts deadline notes.
 * The backfill runs even when the KVS mirror is unavailable.
 */
export async function handler(): Promise<void> {
  await sweepRecentIssues();
  await remindDueCases();
}

async function sweepRecentIssues(): Promise<void> {
  let found: Awaited<ReturnType<typeof findRecentIssues>> = [];
  try {
    found = await findRecentIssues(SWEEP_JQL, SWEEP_PAGE_SIZE);
  } catch (error) {
    logInfo({
      stage: 'sweep-exit',
      reason: 'search-failed',
      error: error instanceof Error ? error.message : 'search-failed',
    });
    return;
  }
  let slots = SWEEP_ANALYSE_LIMIT;
  let analysed = 0;
  let mirrored = 0;
  let kvsReadable = true;
  for (const row of found) {
    if (slots <= 0) break;
    if (!row.hasCase) {
      slots -= 1;
      try {
        const result = await analyseIssueNow(row.key);
        if (result === 'written') analysed += 1;
        else logInfo({
          stage: 'sweep-skip',
          issueKey: row.key,
          reason: result === 'present' ? 'case-already-stored' : result === 'skipped' ? 'not-service-project' : 'issue-not-found',
        });
      } catch (error) {
        logInfo({
          stage: 'sweep-skip',
          issueKey: row.key,
          reason: 'analyse-failed',
          error: error instanceof Error ? error.message : 'analyse-failed',
        });
      }
      continue;
    }
    if (!kvsReadable) continue;
    const copied = await copyStoredCaseToMirror(row.key);
    if (copied === 'failed') kvsReadable = false;
    else if (copied === 'mirrored') {
      slots -= 1;
      mirrored += 1;
    }
  }
  logInfo({ stage: 'sweep', scanned: found.length, analysed, mirrored });
}

/** Copy an existing issue property into KVS. Does not re-analyse. Already mirrored is a no-op. */
async function copyStoredCaseToMirror(issueKey: string): Promise<'mirrored' | 'present' | 'skipped' | 'failed'> {
  let existing: Awaited<ReturnType<typeof readMirroredCase>>;
  try {
    existing = await readMirroredCase(issueKey);
  } catch (error) {
    logInfo({
      stage: 'sweep-skip',
      issueKey,
      reason: 'mirror-failed',
      error: error instanceof Error ? error.message : 'mirror-failed',
    });
    return 'failed';
  }
  if (existing) return 'present';
  let stored: Awaited<ReturnType<typeof readCaseProperty>>;
  try {
    stored = await readCaseProperty(issueKey);
  } catch (error) {
    logInfo({
      stage: 'sweep-skip',
      issueKey,
      reason: 'property-unreadable',
      error: error instanceof Error ? error.message : 'property-unreadable',
    });
    return 'skipped';
  }
  if (!stored) {
    logInfo({ stage: 'sweep-skip', issueKey, reason: 'property-missing' });
    return 'skipped';
  }
  try {
    await mirrorCase(issueKey, stored);
    return 'mirrored';
  } catch (error) {
    logInfo({
      stage: 'sweep-skip',
      issueKey,
      reason: 'mirror-failed',
      error: error instanceof Error ? error.message : 'mirror-failed',
    });
    return 'failed';
  }
}

/** A case stored before the register index existed has no index fields, so the register cannot list it. Re-store a few per run. */
const INDEX_BACKFILL_PER_RUN = 5;

/** Re-save a case with its index fields. A failure is logged and the KVS copy is still marked, so one bad work item cannot block the others. */
async function backfillRegisterIndex(issueKey: string, record: FairReplyCase): Promise<FairReplyCase> {
  let indexed = record;
  try {
    // The KVS copy leaves out comment bodies, so the issue property is the source when it exists.
    indexed = withRegisterIndex((await readCaseProperty(issueKey)) ?? record);
    await persistCase(issueKey, indexed);
    logInfo({ stage: 'index-backfill', issueKey });
  } catch (error) {
    logInfo({ stage: 'index-backfill-skip', issueKey, error: error instanceof Error ? error.message : 'backfill-failed' });
    try {
      await mirrorCase(issueKey, indexed);
    } catch {
      // The next run tries again.
    }
  }
  return indexed;
}

/** Claim-before-post: the sent marker is saved first, so any later failure leaves at most one note. */
export async function remindDueCases(): Promise<void> {
  const now = new Date();
  const rows = await listMirroredCases();
  let backfilled = 0;
  for (const row of rows) {
    if (typeof row.record.isComplaint === 'boolean' && row.record.fairReplyState === undefined && backfilled < INDEX_BACKFILL_PER_RUN) {
      backfilled += 1;
      row.record = await backfillRegisterIndex(row.issueKey, row.record);
    }
    try {
      const phase = reminderPhase(row.record, now);
      if (!phase || !shouldRemind(row.record, now)) continue;
      const key = reminderKey(row.record, phase);
      const state = await readReminderState(row.issueKey);
      if (state && (state.keys.includes(key) || now.getTime() - new Date(state.lastAt).getTime() < 24 * 60 * 60 * 1000)) continue;
      await writeReminderState(row.issueKey, { keys: [...(state?.keys ?? []), key], lastAt: now.toISOString() });
      await postInternalComment(row.issueKey, reminderText(row.record, row.issueKey));
      const current = (await readCaseProperty(row.issueKey)) ?? row.record;
      await persistCase(row.issueKey, { ...current, remindedAt: now.toISOString() });
    } catch (error) {
      logInfo({ stage: 'remind-skip', issueKey: row.issueKey, error: error instanceof Error ? error.message : 'remind-failed' });
    }
  }
}
