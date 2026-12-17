// Which browser errors are a lost connection or an outdated tab (src/lib/app-errors.ts).
import assert from "node:assert/strict";
const { isConnectionLost, isOldVersion } = await import("./build/app-errors.mjs");
const err = (message, name = "Error") => Object.assign(new Error(message), { name });

for (const m of ["Failed to fetch", "Load failed", "network error", "NetworkError when attempting to fetch resource.", "Load failed (apex-dms-livid.vercel.app)"]) {
  assert.equal(isConnectionLost(err(m, "TypeError")), true, m);
  assert.equal(isOldVersion(err(m, "TypeError")), false, m);
}
for (const e of [
  err("Loading chunk 9196 failed.\n(error: https://x/_next/static/chunks/9196.js)", "ChunkLoadError"),
  err('Server Action "40ab" was not found on the server. \nRead more: https://nextjs.org', "UnrecognizedActionError"),
  err("Failed to find Server Action. This request might be from an older or newer deployment."),
]) {
  assert.equal(isOldVersion(e), true, e.message);
  assert.equal(isConnectionLost(e), false, e.message);
}
// real faults are still reported
for (const e of [err("Cannot read properties of null (reading 'parentNode')", "TypeError"), err("Payment network error code 5"), undefined, null, "text"]) {
  assert.equal(isConnectionLost(e), false);
  assert.equal(isOldVersion(e), false);
}
console.log("ok  lost connections and outdated tabs are told apart from real faults");
