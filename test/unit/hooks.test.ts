import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  hookLocations,
  hookTarget,
  installHooks,
  resolveProgram,
  uninstallHooks,
  type HookEnv,
  type HookLocations,
} from "../../src/integrations/hooks.js";
import { tempHome, type TempHome } from "../fixtures/temp-home.js";

let temp: TempHome;
let locations: HookLocations;
let env: HookEnv;

beforeEach(() => {
  temp = tempHome();
  locations = hookLocations(temp.env, temp.home);
  env = { ...locations, program: ["overnote-axi"] };
});

afterEach(() => temp.remove());

const COMMAND = "overnote-axi home --limit 3 --pinned-limit 3";
const ENTRY = { matcher: "", hooks: [{ type: "command", command: COMMAND, timeout: 10 }] };

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

describe("Claude Code settings.json", () => {
  const file = () => hookTarget(locations, "claude").file;

  it("keeps other keys and hooks in order and adds its entry last", () => {
    const other = { matcher: "startup", hooks: [{ type: "command", command: "other-tool home" }] };
    write(file(), JSON.stringify({ model: "opus", hooks: { PreToolUse: [], SessionStart: [other] }, z: 1 }));
    expect(installHooks(env, ["claude"])[0]!.change).toBe("installed");
    const text = readFileSync(file(), "utf8");
    expect(Object.keys(JSON.parse(text))).toEqual(["model", "hooks", "z"]);
    expect(readJson(file())).toEqual({ model: "opus", hooks: { PreToolUse: [], SessionStart: [other, ENTRY] }, z: 1 });
  });

  it("leaves a file that does not parse alone and reports IO_ERROR", () => {
    write(file(), "{ not json");
    expect(installHooks(env, ["claude"])).toEqual([
      {
        agent: "claude",
        file: file(),
        change: "error",
        code: "IO_ERROR",
        reason: "settings.json is not valid JSON; fix it by hand, then run setup again",
      },
    ]);
    expect(readFileSync(file(), "utf8")).toBe("{ not json");
  });

  it("writes through a symlinked settings file to its target", () => {
    const target = path.join(temp.root, "dotfiles", "settings.json");
    write(target, '{"theme": "dark"}');
    mkdirSync(path.dirname(file()), { recursive: true });
    symlinkSync(target, file());
    installHooks(env, ["claude"]);
    expect(readJson(target)).toEqual({ theme: "dark", hooks: { SessionStart: [ENTRY] } });
    expect(realpathSync(file())).toBe(realpathSync(target));
  });

  it("leaves a user's own hook that only mentions the name alone on install and uninstall", () => {
    const mine = { matcher: "", hooks: [{ type: "command", command: "cd ~/code/GitHub/overnote-axi && npm run x" }] };
    write(file(), JSON.stringify({ hooks: { SessionStart: [mine] } }));
    expect(installHooks(env, ["claude"])[0]!.change).toBe("installed");
    expect(readJson(file())).toEqual({ hooks: { SessionStart: [mine, ENTRY] } });
    expect(uninstallHooks(locations, ["claude"])[0]!.change).toBe("removed");
    expect(readJson(file())).toEqual({ hooks: { SessionStart: [mine] } });
  });
});

describe("Codex", () => {
  const hooksFile = () => hookTarget(locations, "codex").file;
  const configFile = () => path.join(temp.codexHome, "config.toml");

  it("touches neither file when hooks.json does not parse", () => {
    write(hooksFile(), "nope");
    write(configFile(), 'model = "o3"\n');
    expect(installHooks(env, ["codex"])[0]).toMatchObject({ change: "error", code: "IO_ERROR" });
    expect(readFileSync(configFile(), "utf8")).toBe('model = "o3"\n');
  });

  it("restores hooks.json when the config.toml write fails, so the pair stays consistent", () => {
    const before = JSON.stringify({ hooks: { Stop: [] } });
    write(hooksFile(), before);
    write(configFile(), 'model = "o3"\n');
    // A directory where config.toml should be makes only that write fail; the plan reads it as
    // missing, so hooks.json is written first and must be rolled back.
    const config = configFile();
    rmSync(config);
    mkdirSync(config);
    expect(installHooks(env, ["codex"])[0]).toMatchObject({ change: "error", code: "IO_ERROR" });
    expect(readFileSync(hooksFile(), "utf8")).toBe(before);

    rmSync(hooksFile());
    expect(installHooks(env, ["codex"])[0]).toMatchObject({ change: "error" });
    expect(existsSync(hooksFile())).toBe(false);
  });
});

describe("OpenCode", () => {
  const file = () => hookTarget(locations, "opencode").file;

  it("never overwrites or removes a plugin it did not write", () => {
    write(file(), "export const Mine = async () => ({});\n");
    expect(installHooks(env, ["opencode"])[0]).toMatchObject({
      change: "error",
      code: "IO_ERROR",
      reason:
        "plugins/overnote-axi.js exists and was not written by setup, so it is left alone; move it away, then run setup again",
    });
    expect(uninstallHooks(locations, ["opencode"])[0]).toEqual({
      agent: "opencode",
      file: file(),
      change: "skipped",
      reason: "not written by setup, so it is left alone",
    });
    expect(readFileSync(file(), "utf8")).toBe("export const Mine = async () => ({});\n");
  });
});

describe("resolveProgram", () => {
  const source = (overrides: Partial<{ binPath: string; execPath: string; pathEnv: string }> = {}) => ({
    binPath: temp.binPath,
    execPath: "/opt/node/bin/node",
    pathEnv: temp.binDir,
    ...overrides,
  });

  it("uses node and the real script path when the bare name is not on PATH", () => {
    expect(resolveProgram(source())).toEqual(["/opt/node/bin/node", realpathSync(temp.binPath)]);
  });
});
