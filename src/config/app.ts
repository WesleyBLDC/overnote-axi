/** The installed Overnote.app: where it is, and whether it opens links to notes. */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import type { NoteLinkOpener } from "@overnote/core/text";

const NOTE_LINK_SCHEME = "overnote";
const PLUTIL_TIMEOUT_MS = 2000;

/**
 * OVERNOTE_APP_PATH when set (test/setup.ts points it nowhere, so no test finds the real app), else
 * /Applications, else ~/Applications; null when none exists.
 */
export function findApp(env: Readonly<Record<string, string | undefined>>, home: string): string | null {
  const candidates =
    env.OVERNOTE_APP_PATH !== undefined
      ? [env.OVERNOTE_APP_PATH]
      : ["/Applications/Overnote.app", path.join(home, "Applications", "Overnote.app")];
  return candidates.find((candidate) => candidate !== "" && existsSync(candidate)) ?? null;
}

/**
 * What opens the links this CLI writes: `app` when the installed Overnote.app declares the
 * `overnote` URL scheme (releases up to 0.6.0 do not), else `extension`. Reading never asks: both
 * forms always name a note.
 */
export function noteLinkOpener(app: string | null): NoteLinkOpener {
  return app !== null && urlSchemes(app).includes(NOTE_LINK_SCHEME) ? "app" : "extension";
}

/** The URL schemes an app bundle's Info.plist declares; none when it cannot be read. */
function urlSchemes(app: string): string[] {
  const plist = path.join(app, "Contents", "Info.plist");
  try {
    // plutil ships with macOS and reads both the XML and the binary form.
    const json = execFileSync("/usr/bin/plutil", ["-extract", "CFBundleURLTypes", "json", "-o", "-", plist], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: PLUTIL_TIMEOUT_MS,
    });
    const types = JSON.parse(json) as { CFBundleURLSchemes?: string[] }[];
    return types.flatMap((type) => type.CFBundleURLSchemes ?? []).map((scheme) => scheme.toLowerCase());
  } catch {
    return [];
  }
}
