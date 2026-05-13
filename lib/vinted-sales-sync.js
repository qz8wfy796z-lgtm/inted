export function mergeVintedSalesIntoDatabase(db, parsedSales) {
  const existingById = new Map(db.sales.map((sale) => [sale.id, sale]));
  const freshSales = [];

  for (const sale of parsedSales) {
    const existing = existingById.get(sale.id);
    if (!existing) {
      freshSales.push(sale);
      continue;
    }

    Object.assign(existing, {
      ...existing,
      ...sale,
      buyerName: sale.buyerName || existing.buyerName || "",
      conversationUrl: sale.conversationUrl || existing.conversationUrl || "",
      conversationId: sale.conversationId || existing.conversationId || "",
      itemId: sale.itemId || existing.itemId || "",
      transactionId: sale.transactionId || existing.transactionId || "",
      shipmentId: sale.shipmentId || existing.shipmentId || "",
      relayAddress: sale.relayAddress || existing.relayAddress || "",
      relayName: sale.relayName || existing.relayName || "",
      relayCarrier: sale.relayCarrier || existing.relayCarrier || "",
      dropOffDeadline: sale.dropOffDeadline || existing.dropOffDeadline || "",
      imageUrl: sale.imageUrl || existing.imageUrl || "",
      brand: sale.brand || existing.brand || "",
      size: sale.size || existing.size || "",
      shipment: {
        pdfUrl: sale.shipment?.pdfUrl || existing.shipment?.pdfUrl || "",
        printUrl: sale.shipment?.printUrl || existing.shipment?.printUrl || "",
        trackingNumber: sale.shipment?.trackingNumber || existing.shipment?.trackingNumber || "",
        status: sale.shipment?.status || existing.shipment?.status || "",
        relayAddress: sale.shipment?.relayAddress || existing.shipment?.relayAddress || sale.relayAddress || existing.relayAddress || "",
        relayName: sale.shipment?.relayName || existing.shipment?.relayName || sale.relayName || existing.relayName || "",
        carrier: sale.shipment?.carrier || existing.shipment?.carrier || sale.relayCarrier || existing.relayCarrier || "",
        dropOffDeadline:
          sale.shipment?.dropOffDeadline ||
          existing.shipment?.dropOffDeadline ||
          sale.dropOffDeadline ||
          existing.dropOffDeadline ||
          ""
      }
    });
  }

  db.sales = [...freshSales, ...db.sales];
  db.imports.unshift({
    id: `import_${Date.now()}`,
    type: "vinted",
    createdAt: new Date().toISOString(),
    itemsCreated: freshSales.length,
    status: "success",
    message: `${freshSales.length} nouvelles ventes Vinted synchronisees`
  });

  return {
    db,
    imported: freshSales.length
  };
}
