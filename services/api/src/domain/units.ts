import Decimal from 'decimal.js';

export interface Conversion {
  fromUom: string;
  toUom: string;
  factor: Decimal.Value;
}

/**
 * Convert a quantity between units. A direct conversion is preferred, then a
 * reverse conversion (1 / factor). We deliberately do not chain conversions:
 * ambiguous chains are a common source of silent inventory errors.
 */
export function convertQuantity(
  quantity: Decimal.Value,
  fromUom: string,
  toUom: string,
  conversions: Conversion[],
): Decimal {
  const qty = new Decimal(quantity);
  if (fromUom === toUom) return qty;

  const direct = conversions.find((c) => c.fromUom === fromUom && c.toUom === toUom);
  if (direct) return qty.mul(direct.factor);

  const reverse = conversions.find((c) => c.fromUom === toUom && c.toUom === fromUom);
  if (reverse) return qty.div(reverse.factor);

  throw new Error(`No unit conversion from ${fromUom} to ${toUom}`);
}

export function calculateBomRequirement(
  bomLineQty: Decimal.Value,
  bomOutputQty: Decimal.Value,
  workOrderQty: Decimal.Value,
  scrapPercent: Decimal.Value = 0,
): Decimal {
  const output = new Decimal(bomOutputQty);
  if (output.lte(0)) throw new Error('BOM output quantity must be greater than zero');
  const scrap = new Decimal(scrapPercent);
  if (scrap.lt(0) || scrap.gte(100)) throw new Error('Scrap percent must be between 0 and 100');
  return new Decimal(bomLineQty)
    .div(output)
    .mul(workOrderQty)
    .mul(new Decimal(1).plus(scrap.div(100)));
}
