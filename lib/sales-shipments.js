import { fetchVintedOrders, resolveVintedSaleShipmentAction } from "@/lib/vinted";

export async function ensureSaleShipmentLabel(db, saleId) {
  const sale = db.sales.find((item) => item.id === saleId);

  if (!sale) {
    throw new Error("Vente introuvable");
  }

  if (sale.shipment?.printUrl || sale.shipment?.pdfUrl) {
    return sale;
  }

  let directResolutionError = null;
  try {
    const resolvedShipment = await resolveVintedSaleShipmentAction({
      transactionId: sale.transactionId,
      shipmentId: sale.shipmentId,
      conversationId: sale.conversationId,
      itemId: sale.itemId
    });

    sale.transactionId = resolvedShipment.transactionId || sale.transactionId || "";
    sale.shipmentId = resolvedShipment.shipmentId || sale.shipmentId || "";
    sale.itemId = resolvedShipment.itemId || sale.itemId || "";
    sale.shipment = {
      ...sale.shipment,
      pdfUrl: resolvedShipment.url || sale.shipment?.pdfUrl || "",
      printUrl: resolvedShipment.url || sale.shipment?.printUrl || sale.shipment?.pdfUrl || "",
      status: sale.shipment?.status || sale.rawMarketplaceStatus || sale.status || ""
    };
    return sale;
  } catch (error) {
    directResolutionError = error;
  }

  try {
    const syncedSales = await fetchVintedOrders();
    const freshMatch = syncedSales.find((item) => item.id === saleId);
    if (freshMatch?.shipment?.printUrl || freshMatch?.shipment?.pdfUrl) {
      sale.shipment = {
        ...sale.shipment,
        pdfUrl: freshMatch.shipment?.pdfUrl || "",
        printUrl: freshMatch.shipment?.printUrl || freshMatch.shipment?.pdfUrl || ""
      };
      sale.transactionId = freshMatch.transactionId || sale.transactionId || "";
      sale.shipmentId = freshMatch.shipmentId || sale.shipmentId || "";
      sale.itemId = freshMatch.itemId || sale.itemId || "";
      return sale;
    }
  } catch (error) {
    throw new Error(error.message || "Synchronisation Vinted impossible.");
  }

  throw new Error(
    directResolutionError?.message || "Aucun bordereau vendeur n'a ete retourne par Vinted pour cette vente."
  );
}
