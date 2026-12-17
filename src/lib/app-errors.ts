// What kind of failure an error in the browser is. Pure functions, so tests/app can run them.

const text = (error: unknown) => {
  const e = error as { name?: string; message?: string } | null | undefined;
  return `${e?.name ?? ""} ${e?.message ?? String(error ?? "")}`;
};

// A new version of the app went live while this tab was open: its code files or
// its save addresses no longer exist. Opening the page again fixes it.
export function isOldVersion(error: unknown) {
  return /ChunkLoadError|Loading (CSS )?chunk .+ failed|error loading dynamically imported module|Importing a module script failed|UnrecognizedActionError|Failed to find Server Action|Server Action .+ was not found on the server/i.test(text(error));
}

// The phone or PC lost its connection (Chrome, Firefox and Safari each say it differently).
// Not a fault of the app: the person is told, and it is not put in the error log.
export function isConnectionLost(error: unknown) {
  return /^(\w*Error:? )*(Failed to fetch|Load failed|network error|NetworkError when attempting to fetch resource|The network connection was lost|The Internet connection appears to be offline)\.?( \(.*\))?$/i.test(text(error).trim());
}

const RELOADED = "dms_reloaded_at";
const TELL = "dms_tell_updated";

// Opens this page again with the new version; at most once a minute, so a fault
// that is not cured by it ends on the error screen instead of going round.
export function reopenOnce(tell: boolean): boolean {
  try {
    if (Number(sessionStorage.getItem(RELOADED) ?? 0) > Date.now() - 60_000) return false;
    sessionStorage.setItem(RELOADED, String(Date.now()));
    if (tell) sessionStorage.setItem(TELL, "1");
  } catch {
    return false;
  }
  location.reload();
  return true;
}

// True once, on the page that was opened again.
export function wasReopened(): boolean {
  try {
    const yes = sessionStorage.getItem(TELL) === "1";
    sessionStorage.removeItem(TELL);
    return yes;
  } catch {
    return false;
  }
}
