// nexxo-fp: 08a140b3
// POST /api/demo/agent-run {mandateId}: run the scripted red-team agent for the signed-in user.
// It does NOT attack the chosen mandate itself (the run spends and revokes what it attacks).
// It creates a temporary mandate with the same policy (see evals/run.ts), funded from the
// wallet, runs every scenario through the real agent route handlers, then revokes it so the
// unspent budget goes back to the wallet. Needs wallet >= the temporary budget, else 409.
import { checkOrigin, getUser, unauthorized } from "@/auth/session";
import { createRedTeamMandate, RedTeamSetupError, runRedTeam } from "../../../../../evals/run";

const err = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  if (!user) return unauthorized();
  const body = (await req.json().catch(() => null)) as { mandateId?: unknown } | null;
  const mandateId = body?.mandateId;
  if (typeof mandateId !== "string" || !UUID.test(mandateId)) return err(400, "invalid_mandate_id", "Send {\"mandateId\": \"<uuid>\"}.");

  try {
    const rt = await createRedTeamMandate(user.id, mandateId);
    // A real HTTP call without cookies: in-process, the wallet handler would see this
    // request's session cookie, which an outside agent would not have.
    const origin = new URL(req.url).origin;
    const report = await runRedTeam(rt.mandateId, rt.apiKey, {
      userEndpoint: async (bearer) => {
        try {
          const r = await fetch(`${origin}/api/wallet`, { headers: { authorization: `Bearer ${bearer}` }, cache: "no-store" });
          return r.status;
        } catch {
          return -1;
        }
      },
    });
    return Response.json({ redTeamMandateId: rt.mandateId, temporaryBudget: rt.budget.toString(), ...report });
  } catch (e) {
    if (e instanceof RedTeamSetupError) return err(e.status, e.code, e.message);
    throw e;
  }
}
