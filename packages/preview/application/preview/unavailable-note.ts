// Shows, in a story pane of a kit delivered in several stylings, why a story
// has nothing to render in the styling the pane shows: the styling leaves the
// story's component out, so the pane's registry has no story of that id and
// the framework mounts nothing. The host says so after each story it tells
// the pane to mount, and the line stands in the mount element in the story's
// place, where the pane's size follows it. Loaded only by the module a pane
// of such a kit picks its styling's registry through; a kit with one styling
// never loads it.
import {
  PREVIEW_MESSAGE,
  PREVIEW_MOUNT_ELEMENT_ID,
  readPreviewMessage,
} from "../../src/protocol";

/** The attribute the pane marks its note with. */
const NOTE_ATTRIBUTE = "data-preview-unavailable";

window.addEventListener("message", (event: MessageEvent) => {
  const message = readPreviewMessage(event.data);
  if (message?.type !== PREVIEW_MESSAGE.unavailable) return;
  const mount = document.getElementById(PREVIEW_MOUNT_ELEMENT_ID);
  if (!mount) return;
  for (const note of mount.querySelectorAll(`:scope > [${NOTE_ATTRIBUTE}]`))
    note.remove();
  if (typeof message.reason !== "string") return;
  const note = document.createElement("p");
  note.setAttribute(NOTE_ATTRIBUTE, "");
  note.setAttribute("role", "status");
  note.textContent = message.reason;
  mount.appendChild(note);
});
