import { NextResponse } from "next/server";
import { diagnoseVintedConnection } from "@/lib/vinted";

export async function GET() {
  try {
    const diagnosis = await diagnoseVintedConnection();
    return NextResponse.json({ ok: true, diagnosis });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error.message
      },
      { status: 400 }
    );
  }
}
