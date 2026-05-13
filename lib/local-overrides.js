export function applySalesOverrides(sales, settings) {
  const salesOverrides = settings?.localOverrides?.sales || {};
  return sales.map((sale) => applyOverride(sale, salesOverrides[sale.id]));
}

export function applyPurchasesOverrides(purchases, settings) {
  const purchaseOverrides = settings?.localOverrides?.purchases || {};
  return purchases.map((purchase) => applyOverride(purchase, purchaseOverrides[purchase.id]));
}

function applyOverride(record, override) {
  if (!override) {
    return record;
  }

  const nextRecord = {
    ...record,
    ...override
  };

  if (override.shipment) {
    nextRecord.shipment = {
      ...(record.shipment || {}),
      ...override.shipment
    };
  }

  return nextRecord;
}
