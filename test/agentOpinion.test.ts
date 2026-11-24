import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { confirmDecision, secondOpinionFromText } from '../src/agent/opinion';
import { analyseTicket } from '../src/case/analyse';

const created = '2026-11-06T09:02:00.000Z';

async function billingCase() {
  return analyseTicket({
    summary: 'Duda sobre mi factura',
    description:
      'Quería comentar un cargo del recibo. Es la tercera vez que os lo digo y exijo que me devolváis los 48 €. También necesito la factura corregida.',
    created,
  });
}

describe('second opinion', () => {
  it('numbers sentences and does not mark the case as changed', () => {
    const text = 'Duda sobre mi factura\nQuería comentar un cargo. Exijo que me devolváis los 48 €.';
    const opinion = secondOpinionFromText(text);
    expect(opinion.changed).toBe(false);
    expect(opinion.sentences.map((row) => row.number)).toEqual([1, 2, 3]);
    expect(opinion.sentences[2]?.sentence).toContain('48');
    expect(opinion.decision.isComplaint).toBe(true);
    expect(opinion.sentences.some((row) => row.ruleId)).toBe(true);
  });
});

describe('confirm complaint', () => {
  it('rejects an empty reason and leaves the case untouched', async () => {
    const record = await billingCase();
    const outcome = confirmDecision(record, 'confirm', '   ', '2026-11-07T11:10:00.000Z');
    expect(outcome.error).toBe('A reason is required.');
    expect(outcome.changed).toBe(false);
    expect(outcome.record).toBe(record);
    expect(outcome.record.startedAt).toBe(created);
  });

  it('keeps startedAt on confirm and clears the deadline on dismiss', async () => {
    const record = await billingCase();
    const confirmed = confirmDecision(record, 'confirm', 'The demand is a complaint.', '2026-11-07T11:10:00.000Z');
    expect(confirmed.error).toBeNull();
    expect(confirmed.record.startedAt).toBe(record.startedAt);
    expect(confirmed.record.confirmation).toBe('confirmed');
    expect(confirmed.record.deadlineAt).toBe(record.deadlineAt);

    const dismissed = confirmDecision(record, 'dismiss', 'This is a how-to question.', '2026-11-07T11:10:00.000Z');
    expect(dismissed.record.startedAt).toBe(record.startedAt);
    expect(dismissed.record.deadlineAt).toBeNull();
    expect(dismissed.record.isComplaint).toBe(false);
  });
});

describe('reusable skill and mcp', () => {
  it('points every skill and mcp tool at an action, with short keys', () => {
    const doc = parse(readFileSync('manifest.yml', 'utf8')) as {
      modules: {
        action: Array<{ key: string }>;
        'rovo:skill': Array<{ key: string; dependencies: { tools: string[] } }>;
        'rovo:mcp': Array<{ key: string; name: string; tools: string[] }>;
      };
    };
    const actionKeys = new Set(doc.modules.action.map((action) => action.key));
    const skill = doc.modules['rovo:skill'][0];
    const mcp = doc.modules['rovo:mcp'][0];
    expect(skill).toBeDefined();
    expect(mcp).toBeDefined();
    expect(mcp.name.length).toBeLessThanOrEqual(30);
    expect(mcp.tools.length).toBeLessThanOrEqual(50);
    for (const key of [...skill.dependencies.tools, ...mcp.tools, ...actionKeys]) {
      expect(key.length).toBeLessThan(64);
    }
    for (const key of [...skill.dependencies.tools, ...mcp.tools]) {
      expect(actionKeys.has(key)).toBe(true);
    }
    const skillFile = readFileSync('skills/complaint-handling/SKILL.md', 'utf8');
    const front = skillFile.split('---')[1] ?? '';
    const meta = parse(front) as { name?: string; description?: string; 'allowed-tools'?: string };
    expect(meta.name).toBe('complaint-handling');
    expect((meta.description ?? '').length).toBeGreaterThanOrEqual(50);
    const allowed = new Set((meta['allowed-tools'] ?? '').split(/\s+/).filter(Boolean));
    for (const key of skill.dependencies.tools) expect(allowed.has(key)).toBe(true);
    expect(skillFile).toMatch(/ask the person to confirm/i);
    expect(readFileSync('docs/agents/SKILL.md', 'utf8')).toContain('confirm-complaint');
  });
});
