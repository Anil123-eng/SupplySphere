import { describe, expect, it } from 'vitest';
import { date, money, percentage, quantity, statusTone, titleCase } from './format';

describe('format helpers', () => {
  it('formats currency with the requested currency code', () => {
    expect(money(1234.5, 'USD')).toBe('$1,234.50');
    expect(money('99', 'EUR')).toContain('99.00');
  });

  it('formats quantities with up to three decimals and an optional UoM', () => {
    expect(quantity(12.5, 'KG')).toBe('12.5 KG');
    expect(quantity('1000')).toBe('1,000');
    expect(quantity(undefined, 'EA')).toBe('0 EA');
  });

  it('returns a placeholder for missing dates', () => {
    expect(date(null)).toBe('—');
    expect(date('not-a-date')).toBe('—');
    expect(date('2026-03-09T00:00:00.000Z')).toMatch(/2026/);
  });

  it('converts enum values to readable labels', () => {
    expect(titleCase('PENDING_APPROVAL')).toBe('Pending Approval');
    expect(titleCase(null)).toBe('—');
  });

  it('maps statuses to semantic tones', () => {
    expect(statusTone('PASSED')).toBe('green');
    expect(statusTone('QUALITY_HOLD')).toBe('slate');
    expect(statusTone('FAILED')).toBe('red');
    expect(statusTone('IN_PROGRESS')).toBe('blue');
    expect(statusTone('QUARANTINE')).toBe('amber');
  });

  it('formats percentages defensively', () => {
    expect(percentage(97.456)).toBe('97.5%');
    expect(percentage(null)).toBe('—');
    expect(percentage('nope')).toBe('—');
  });
});
