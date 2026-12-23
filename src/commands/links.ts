/** `links <note>`. The notes a note links to and the live notes linking back. */
import { displayTitle } from "@overnote/core/text";

import { ok, type CommandSpec } from "../command.js";
import { joinBlocks, renderDetail, renderEmpty, renderHelp, renderRows } from "../output/render.js";
import { resolveNote } from "../store/refs.js";
import { summaryTitle } from "./note-columns.js";
import { LINK_COLUMNS, outgoingLinks, readHint } from "./outgoing.js";
import { NOTE_ARG } from "./shared.js";

export const command: CommandSpec = {
  name: "links",
  positionals: [NOTE_ARG],
  flags: [],
  notes: [
    "A link to a note is overnote://note/<id>, or the older raycast://extensions/wesleybldc/overnote/... form",
    "Backlinks are live notes whose markdown links to this note",
  ],
  examples: ["overnote-axi links current"],
  run: async (args, context) => {
    const { note, outgoing, backlinks } = context.reader().snapshot((reader) => {
      const found = resolveNote(reader, args.positionals[0] ?? "", { allowTrashed: true, command: "links" });
      const sources = reader.backlinks(found.id).map((source) => ({ id: source.id, title: summaryTitle(source) }));
      return { note: found, outgoing: outgoingLinks(reader, found), backlinks: sources };
    });

    const hints = [...readHint(outgoing, "the notes it links to"), ...readHint(backlinks, "the notes linking to it")];
    return ok(
      joinBlocks([
        renderDetail({
          note: `${note.id} ${displayTitle(note)}`,
          state: note.deletedAt === null ? undefined : "trashed",
        }),
        outgoing.length > 0 ? renderRows("outgoing", outgoing, LINK_COLUMNS) : renderEmpty("outgoing", "0 links"),
        backlinks.length > 0
          ? renderRows("backlinks", backlinks, LINK_COLUMNS)
          : renderEmpty("backlinks", "0 notes link here"),
        renderHelp(hints.length > 0 ? hints : [`overnote-axi link ${note.id} --into <other note>`]),
      ]),
    );
  },
};
