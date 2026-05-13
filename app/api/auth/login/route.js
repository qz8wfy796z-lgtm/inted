import { NextResponse } from "next/server";
import { createSessionForEmail, SESSION_COOKIE_NAME } from "@/lib/auth";

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const session = await createSessionForEmail(body.email);

    const response = NextResponse.json({
      ok: true,
      user: {
        email: session.email,
        isAdmin: session.isAdmin
      }
    });

    response.cookies.set(SESSION_COOKIE_NAME, session.token, {
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
      maxAge: 60 * 60 * 24 * 30
    });

    return response;
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error?.message || "Connexion impossible."
      },
      { status: 400 }
    );
  }
}
