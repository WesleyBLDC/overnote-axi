/** The notes a note links to, as `read` and `links` print them, and the exact command that reads them. */
import { displayTitle } from "@overnote/core/text";

import { extractNoteLinks } from "../domain/deeplink.js";
import type { Note, NoteId, NotesReader } from "../domain/types.js";
import { column } from "../output/render.js";

export interface LinkedNote {
  id: NoteId;
  title: string;
}

/** The title a link shows when its note no longer exists. */
export const MISSING_TITLE = "(missing)";

export const LINK_COLUMNS = [
  column<LinkedNote>("id", (note) => note.id),
  column<LinkedNote>("title", (note) => note.title),
];

/** Call inside the command's snapshot. */
export function outgoingLinks(reader: NotesReader, note: Pick<Note, "markdown">): LinkedNote[] {
  return extractNoteLinks(note.markdown).map(({ id }) => {
    const target = reader.get(id);
    return { id, title: target ? displayTitle(target) : MISSING_TITLE };
  });
}

/** `overnote-axi read <ids> (<what they are>)`, or nothing when there is no note to read. */
export function readHint(notes: readonly LinkedNote[], what: string): string[] {
  const ids = new Set(notes.filter((note) => note.title !== MISSING_TITLE).map((note) => note.id));
  return ids.size === 0 ? [] : [`overnote-axi read ${[...ids].join(" ")} (${what})`];
}
