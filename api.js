import { base44 } from "@/api/base44Client";

// Every balance change goes through the server. The browser only asks; it never writes coins or gems.
export async function playerAction(action, data = {}) {
  const res = await base44.functions.invoke("playerAction", { action, ...data });
  return res.data; // { ok, profile, ... } or throws on { error }
}
