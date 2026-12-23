import { describe, expect, it } from "vitest";

import { noteLink } from "@overnote/core/text";

import { fakeContext } from "../fixtures/fakes.js";
import { runCli } from "../fixtures/run-cli.js";

describe("open while nothing runs", () => {
  it("starts Overnote.app when it is installed, else opens the Raycast deeplink", async () => {
    for (const app of ["/Applications/Overnote.app", null]) {
      const fake = fakeContext({ findApp: () => app });
      const note = fake.fakes.store.add({ body: "Standup" });
      fake.fakes.store.helperRunning = false;
      expect((await runCli(["open", note.id], fake.context)).code).toBe(0);
      expect(fake.opened).toEqual([app ?? noteLink(note.id, "extension")]);
    }
  });
});
