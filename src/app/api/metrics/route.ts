// nexxo-fp: 66b47766
import { connection } from "next/server";
import { prometheusText } from "@/lib/metrics";

export async function GET() {
  await connection();
  return new Response(prometheusText(), { headers: {
    "Cache-Control": "no-store", "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
  } });
}
