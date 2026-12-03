import { describe, expect, it } from 'vitest';
import { detectByRules } from '../src/detect/rules';

/**
 * Short wording a tester types by hand, written after the r7 set was frozen.
 * These are regression cases for three classes (service down, repeated contact, still no answer), not a blind score.
 */
describe('hand-typed requests', () => {
  it.each([
    ['My internet has been down since yesterday and nobody has fixed it. I want this resolved today.', 'My internet has been down since yesterday and nobody has fixed it.'],
    ['I am not happy with the service. I have called three times and still no answer.', 'I have called three times and still no answer.'],
    ['I have called you three times about my contract and nobody has called back.', 'I have called you three times about my contract and nobody has called back.'],
    ['Os he llamado tres veces y sigo sin respuesta sobre mi factura.', 'Os he llamado tres veces y sigo sin respuesta sobre mi factura.'],
    ['La fibra sigue sin funcionar desde el lunes.', 'La fibra sigue sin funcionar desde el lunes.'],
  ])('reads %s as a complaint and quotes the sentence', (text, quote) => {
    const result = detectByRules(text);
    expect(result.isComplaint).toBe(true);
    expect(result.quote).toBe(quote);
  });

  it.each([
    'How many times can I change my tariff per year?',
    'Is the website down? I could not log in this morning.',
    'Thanks, I called two times and it is solved now.',
  ])('does not read %s as a complaint', (text) => {
    expect(detectByRules(text).isComplaint).toBe(false);
  });
});
