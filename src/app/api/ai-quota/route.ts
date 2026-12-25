import { anonymousRemaining } from "@/lib/ai-quota";
import { isAuthConfigured } from "@/lib/cloud-env";
import { FREE_GENERATE_LIMIT } from "@/lib/free-quota";
import { getUserFromRequest, quotaEnforced } from "@/lib/supabase-server";

export const runtime = "nodejs";

/** How many free generations this browser has left. Read-only. */
export async function GET(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!isAuthConfigured() || !quotaEnforced() || (await getUserFromRequest(req))) {
    return Response.json({ unlimited: true, limit: FREE_GENERATE_LIMIT }, { headers });
  }
  try {
    return Response.json(
      { unlimited: false, limit: FREE_GENERATE_LIMIT, remaining: await anonymousRemaining() },
      { headers },
    );
  } catch {
    // Counter unavailable: let the generate call itself decide.
    return Response.json({ unlimited: true, limit: FREE_GENERATE_LIMIT }, { headers });
  }
}
