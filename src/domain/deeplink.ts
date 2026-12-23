/**
 * Links to notes inside markdown. What one link looks like is core's grammar: `noteLink` writes
 * `overnote://note/<id>` (Overnote.app) or `raycast://extensions/wesleybldc/overnote/toggle-notes?context=...`
 * (the Raycast extension, and every link written before the app had its own), and `noteLinkTarget`
 * reads both. This module only finds and writes such links in text.
 */
import { noteLink, noteLinkTarget, type NoteLinkOpener } from "@overnote/core/text";

import type { NoteId, NoteLink } from "./types.js";

/** Shows the extension's panel on its last note: what `open` falls back to without Overnote.app. */
export const OPEN_NOTES_LINK = "raycast://extensions/wesleybldc/overnote/open-notes";

/**
 * An optional markdown link text (`[label](`) followed by a note link of either form. A raycast
 * context is raw JSON (a hand pasted `{"id":...}`, which may contain spaces) or a URL component,
 * which ends at whitespace or the characters that close a markdown link or autolink.
 */
const LINK_PATTERN =
  /(?:\[((?:\\.|[^\]\\])*)\]\(<?)?(overnote:\/\/note\/[0-9a-z]{26}|raycast:\/\/extensions\/wesleybldc\/overnote\/toggle-notes\?context=(?:\{[^}]*\}|[^\s)>\]"']*))/gi;

/** `[<label>](<link>)`, with the label escaped for markdown link text. */
export function markdownNoteLink(label: string, id: NoteId, opener: NoteLinkOpener): string {
  return `[${label.replace(/[\\[\]]/g, (char) => `\\${char}`)}](${noteLink(id, opener)})`;
}

/** The notes the markdown links to, in either form, in order and each once. */
export function extractNoteLinks(markdown: string): NoteLink[] {
  const links = new Map<NoteId, NoteLink>();
  for (const [, label = "", href = ""] of markdown.matchAll(LINK_PATTERN)) {
    const id = noteLinkTarget(href);
    if (id !== null && !links.has(id)) links.set(id, { id, label: label.replace(/\\(.)/g, "$1") });
  }
  return [...links.values()];
}
