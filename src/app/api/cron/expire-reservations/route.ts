
import { NextResponse } from "next/server";

export const runtime = "nodejs";

function disabledResponse() {
  return NextResponse.json(
    {
      success: false,
      message: "Expiração automática de reservas desativada permanentemente.",
    },
    { status: 410 }
  );
}

export async function GET() {
  return disabledResponse();
}

export async function POST() {
  return disabledResponse();
}
