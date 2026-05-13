import { NextResponse } from "next/server";
import { readCurrentAccountDatabase } from "@/lib/auth";
import { formatCurrency, formatDate } from "@/lib/utils";

export async function GET(_request, { params }) {
  const account = await readCurrentAccountDatabase();
  if (!account) {
    return new NextResponse("Session introuvable", { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }

  const sale = (Array.isArray(account.sales) ? account.sales : []).find((item) => item.id === params.saleId);

  if (!sale) {
    return new NextResponse("Vente introuvable", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }

  if (sale.invoiceUrl) {
    return NextResponse.redirect(sale.invoiceUrl);
  }

  const html = `<!doctype html>
  <html lang="fr">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>Facture ${escapeHtml(sale.productName || "Vinted")}</title>
      <style>
        body { margin: 0; background: #0b1020; color: #eef4ff; font-family: Inter, Arial, sans-serif; }
        .wrap { max-width: 860px; margin: 0 auto; padding: 40px 24px; }
        .sheet { background: #121a2f; border: 1px solid rgba(123,148,197,.18); border-radius: 18px; padding: 28px; }
        .eyebrow { color: #67b8ff; text-transform: uppercase; letter-spacing: .14em; font-size: 12px; font-weight: 700; margin: 0 0 8px; }
        h1 { margin: 0 0 18px; font-size: 34px; }
        .grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 16px; margin-top: 20px; }
        .card { background: rgba(255,255,255,.03); border: 1px solid rgba(123,148,197,.14); border-radius: 14px; padding: 16px; }
        strong { display: block; margin-bottom: 6px; }
        p { margin: 0; color: #9fb1ce; line-height: 1.5; }
        .cta { margin-top: 20px; display: inline-flex; align-items: center; justify-content: center; min-height: 46px; padding: 0 18px; border-radius: 999px; background: linear-gradient(135deg, #1099ff, #2563ff); color: white; text-decoration: none; font-weight: 700; }
        @media print { body { background: white; color: black; } .sheet, .card { border-color: #ddd; background: white; } .cta { display: none; } }
      </style>
    </head>
    <body>
      <div class="wrap">
        <div class="sheet">
          <p class="eyebrow">Facture de vente</p>
          <h1>${escapeHtml(sale.productName || "Article Vinted")}</h1>
          <div class="grid">
            <div class="card">
              <strong>Article</strong>
              <p>${escapeHtml(sale.productName || "Article Vinted")}</p>
            </div>
            <div class="card">
              <strong>Date de vente</strong>
              <p>${escapeHtml(formatDate(sale.saleDate))}</p>
            </div>
            <div class="card">
              <strong>Acheteur</strong>
              <p>${escapeHtml(sale.buyerName || "Acheteur Vinted")}</p>
            </div>
            <div class="card">
              <strong>Montant</strong>
              <p>${escapeHtml(formatCurrency(sale.salePrice))}</p>
            </div>
            <div class="card">
              <strong>Marque / Taille</strong>
              <p>${escapeHtml(sale.brand || "Marque non renseignee")} / ${escapeHtml(sale.size || "Taille non renseignee")}</p>
            </div>
            <div class="card">
              <strong>Commande</strong>
              <p>${escapeHtml(sale.id)}</p>
            </div>
          </div>
          <a class="cta" href="javascript:window.print()">Imprimer ou enregistrer en PDF</a>
        </div>
      </div>
    </body>
  </html>`;

  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8"
    }
  });
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
