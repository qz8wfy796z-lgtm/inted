import { NextResponse } from "next/server";

export async function POST(request) {
  try {
    const payload = await request.json();
    const query = String(payload.query || "").trim();
    if (query.length < 2) {
      return NextResponse.json({ ok: true, suggestions: [] });
    }

    const lat = Number(payload.lat || 0);
    const lng = Number(payload.lng || 0);
    const params = new URLSearchParams({
      q: query,
      limit: "6",
      autocomplete: "1"
    });

    if (Number.isFinite(lat) && Number.isFinite(lng) && lat && lng) {
      params.set("lat", String(lat));
      params.set("lon", String(lng));
    }

    const response = await fetch(`https://api-adresse.data.gouv.fr/search/?${params.toString()}`, {
      headers: { Accept: "application/json" },
      cache: "no-store"
    });

    if (!response.ok) {
      throw new Error("Suggestions d'adresse indisponibles.");
    }

    const payloadJson = await response.json();
    const suggestions = (Array.isArray(payloadJson?.features) ? payloadJson.features : [])
      .map((item) => ({
        label: item?.properties?.label,
        shortLabel: buildShortLabel(item),
        lat: Number(item?.geometry?.coordinates?.[1]),
        lng: Number(item?.geometry?.coordinates?.[0])
      }))
      .filter((item) => item.label && Number.isFinite(item.lat) && Number.isFinite(item.lng));

    return NextResponse.json({ ok: true, suggestions });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error.message || "Suggestions d'adresse indisponibles."
      },
      { status: 400 }
    );
  }
}

function buildShortLabel(item) {
  const props = item?.properties || {};
  const road = firstDefined(props.street, props.name, props.label);
  const houseNumber = firstDefined(props.housenumber, "");
  const suburb = firstDefined(props.city, props.context);
  const postcode = firstDefined(props.postcode, "");
  const left = [houseNumber, road].filter(Boolean).join(" ").trim();
  const right = [postcode, suburb].filter(Boolean).join(" ").trim();
  return [left || item.name || "Adresse", right].filter(Boolean).join(", ");
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}
