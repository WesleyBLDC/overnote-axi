import { describe, expect, it } from "vitest";

import { enableCodexHooks } from "../../src/integrations/codex-config.js";

describe("enableCodexHooks", () => {
  it("appends the table after other content with one blank line, keeping every line", () => {
    const before = 'model = "o3"\n\n[mcp_servers.x]\ncommand = "x"\n';
    expect(enableCodexHooks(before).text).toBe(`${before}\n[features]\nhooks = true\n`);
  });

  it("honors a dotted key at the top level instead of adding a duplicate table", () => {
    expect(enableCodexHooks("features.hooks = true\n")).toEqual({ text: "features.hooks = true\n", changed: false });
    expect(enableCodexHooks("features.hooks = false\n").text).toBe("features.hooks = true\n");
  });
});
