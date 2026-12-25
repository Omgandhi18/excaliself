# Slides live on their frames, and a show is a picture

Every frame is a slide. Its place in the deck, whether it is skipped, and its speaker notes are in the frame's `customData.slide`. There is no deck table and no deck in `appState`.

We chose this because a frame already goes everywhere the drawing goes: autosave, the Room's per-element merge, undo, copies, `.excalidraw` files. A table would need its own sync, permissions, and import and export. `appState` is frozen while a Room is live (ADR 0001).

A show draws the current frame with Excalidraw's own exporter on a separate layer, and leaves the canvas alone. Moving the real canvas would drag along everyone who follows this Participant, replace the saved viewport, and show what lies around the frame. The export to PDF and PPTX uses the same picture.

## Consequences

- Notes are scene data, so everyone who can open the drawing receives them, guests on a view-only link included. The panel shows them only to those who can edit, and says so. Hiding them for real would need the Room to filter elements per seat.
- Two people reordering at once can give two slides the same place. Both tabs then sort them the same way, by where they lie on the canvas.
- A live presentation is Room state in memory: a connection id and a frame id, sent with the roster, so a join, a leave, and an eviction carry it with no message of their own. Watching is opt-in, like Following. Only one runs at a time, and only a seat that can edit gives one.
- Links and embeds in a slide don't work during a show.
