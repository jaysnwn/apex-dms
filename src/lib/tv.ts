import "server-only";

import type { createClient } from "@/lib/supabase/server";

type Server = Awaited<ReturnType<typeof createClient>>;

// Is the signed-in login the office TV's own login? (0070: a TV login is linked
// to one screen and is a member of no business; tv_my_topic answers only for it.)
export async function isTvLogin(supabase: Server): Promise<boolean> {
  const { data, error } = await supabase.rpc("tv_my_topic");
  return !error && typeof data === "string" && data.length > 0;
}

// Where a TV login always goes.
export const TV_PAGE = "/tv.html";
