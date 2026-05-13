import { slugify } from "@/lib/utils";

export function parsePurchaseRow(row) {
  return {
    id: row.id || `purchase_${slugify(row.productName || row.article || "item")}_${Date.now()}`,
    productName: row.productName || row.article || "Article",
    purchaseDate: row.purchaseDate || row.date || new Date().toISOString().slice(0, 10),
    purchasePrice: numberFrom(row.purchasePrice || row.cost || row.prix_achat),
    shippingFees: numberFrom(row.shippingFees || row.frais || row.shipping),
    supplier: row.supplier || row.source || "CSV",
    notes: row.notes || ""
  };
}

export function parseSaleRow(row) {
  return {
    id: row.id || `sale_${slugify(row.productName || row.article || "item")}_${Date.now()}`,
    productName: row.productName || row.article || "Article",
    sku: row.sku || slugify(row.productName || row.article || "item").slice(0, 16).toUpperCase(),
    status: row.status || "completed",
    saleDate: row.saleDate || row.date || new Date().toISOString().slice(0, 10),
    salePrice: numberFrom(row.salePrice || row.price || row.prix_vente),
    fees: numberFrom(row.fees || row.frais),
    shippingCost: numberFrom(row.shippingCost || row.port),
    purchaseId: row.purchaseId || "",
    shipment: {
      pdfUrl: row.pdfUrl || "",
      printUrl: row.printUrl || ""
    },
    source: row.source || "csv"
  };
}

function numberFrom(value) {
  return parseFloat(String(value || "0").replace(",", ".")) || 0;
}

function cleanup(value) {
  return String(value).replace(/\s+/g, " ").trim();
}
