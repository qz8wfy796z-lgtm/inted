import { NextResponse } from "next/server";
import { PDFDocument } from "pdf-lib";
import { mutateCurrentAccount, readCurrentAccountDatabase } from "@/lib/auth";
import { ensureSaleShipmentLabel } from "@/lib/sales-shipments";

export async function POST(request) {
  let payload;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Requete invalide." }, { status: 400 });
  }

  const saleIds = Array.isArray(payload?.saleIds) ? payload.saleIds.map((id) => String(id || "").trim()).filter(Boolean) : [];

  if (!saleIds.length) {
    return NextResponse.json({ ok: false, error: "Aucune vente selectionnee." }, { status: 400 });
  }

  const account = await readCurrentAccountDatabase();
  if (!account) {
    return NextResponse.json({ ok: false, error: "Session introuvable." }, { status: 401 });
  }

  const db = structuredClone(account);
  const printableSales = [];
  const issues = [];

  for (const saleId of saleIds) {
    try {
      const sale = await ensureSaleShipmentLabel(db, saleId);
      const url = sale.shipment?.printUrl || sale.shipment?.pdfUrl || "";

      if (!url) {
        issues.push(`${sale.productName || saleId}: aucun bordereau PDF disponible.`);
        continue;
      }

      printableSales.push({
        id: sale.id,
        productName: sale.productName || sale.id,
        url
      });
    } catch (error) {
      issues.push(`${saleId}: ${error.message || "bordereau indisponible"}`);
    }
  }

  await mutateCurrentAccount(() => db);

  if (!printableSales.length) {
    return NextResponse.json(
      {
        ok: false,
        error: issues[0] || "Aucun bordereau disponible pour les ventes selectionnees."
      },
      { status: 409 }
    );
  }

  const mergedPdf = await PDFDocument.create();

  for (const printableSale of printableSales) {
    const response = await fetch(printableSale.url, {
      headers: {
        Accept: "application/pdf"
      }
    });

    if (!response.ok) {
      issues.push(`${printableSale.productName}: impossible de telecharger le PDF.`);
      continue;
    }

    const contentType = String(response.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("pdf")) {
      issues.push(`${printableSale.productName}: Vinted n'a pas retourne un PDF imprimable.`);
      continue;
    }

    const bytes = await response.arrayBuffer();
    const sourcePdf = await PDFDocument.load(bytes);
    const pageIndexes = sourcePdf.getPageIndices();
    const pages = await mergedPdf.copyPages(sourcePdf, pageIndexes);
    pages.forEach((page) => mergedPdf.addPage(page));
  }

  if (!mergedPdf.getPageCount()) {
    return NextResponse.json(
      {
        ok: false,
        error: issues[0] || "Les bordereaux selectionnes n'ont pas pu etre fusionnes."
      },
      { status: 409 }
    );
  }

  const pdfBytes = await mergedPdf.save();
  const headers = new Headers();
  headers.set("Content-Type", "application/pdf");
  headers.set("Content-Disposition", 'inline; filename="bordereaux-vinted.pdf"');
  headers.set("Cache-Control", "no-store");
  headers.set("X-Printed-Labels", String(printableSales.length));
  if (issues.length) {
    headers.set("X-Print-Issues", issues.join(" | ").slice(0, 1000));
  }

  return new NextResponse(Buffer.from(pdfBytes), {
    status: 200,
    headers
  });
}
