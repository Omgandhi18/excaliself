# A workshop's hidden notes are not in the scene until they are revealed

In a workshop people write notes that nobody else may read until the facilitator reveals them. Such a note is not an element with a "hidden" mark. It lives in the Room next to the scene, in the workshop's own state, and becomes a sticky note element only at the reveal.

We chose this because a scene has many readers: every socket in the Room, the drawing and share pages, previews, version history, templates, copies, exports, the REST API, and AI clients. Withholding marked elements would need a filter in each, now and in every one added later, and one forgotten filter is a leak. What is not in the scene can't leak from it.

## Consequences

- **The Room sends each person only their own notes** (`WORKSHOP_OWN`), and everyone the count, with the roster. The facilitator gets the notes (`WORKSHOP_NOTES`) when they reveal them, not before.
- **The facilitator's tab puts them on the canvas**, as an edit like any other. So the scene keeps its one writer (ADR 0001), and undo, saving, and versions work as they do for any edit. The Room lets go of a note only after that tab says it is in the scene, and a note's element has the note's id, so a tab that dies in between loses nothing and adds nothing twice.
- **The state is stored in a table of its own**, `workshops`, written with the scene. It survives a restart and everyone leaving. It is not a column of `drawings`, as a wide read of that table would take it along.
- **Votes and the timer live there too.** Votes are by element id and are DOM over the canvas, like comment pins, so they are in no export. They go when the workshop ends.
- **A person is a member's id, or a secret key that a guest's browser keeps** and sends when it joins, as a connection id changes on every reconnect. Neither is ever sent out, so nobody learns who wrote or voted what. An admin with access to the database can.
- **A Private drawing without a share link has no Room**, and so no workshop.
