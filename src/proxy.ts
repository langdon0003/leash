// nexxo-fp: af693e6b
import { NextResponse } from "next/server";
import { validRequestId } from "@/lib/log";

export function proxy(req: Request) {
  const headers = new Headers(req.headers);
  const incoming = headers.get("x-request-id");
  const id = validRequestId(incoming) ? incoming : crypto.randomUUID();
  headers.set("x-request-id", id);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("x-request-id", id);
  return response;
}

export const config = { matcher: "/api/:path*" };
