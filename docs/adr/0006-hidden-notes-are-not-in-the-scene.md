# A workshop's hidden notes are not in the scene until they are revealed

In a workshop people write notes that nobody else may read until the facilitator reveals them. Such a note is not an element with a "hidden" mark. It lives in the Room next to the scene, in the workshop's own state, and becomes a sticky note element only at the reveal.

We chose this because a scene has many readers: every socket in the Room, the drawing and share pages, previews, version history, templates, copies, exports, the REST API, and AI clients. Withholding marked elements would need a filter in each, now and in every one added later, and one forgotten filter is a leak. What is not in the scene can't leak from it.

## Consequences

- **The Room sends each person only their own notes** (`WORKSHOP_OWN`), and everyone the count, with the roster. The facilitator gets the notes (`WORKSHOP_NOTES`) when they reveal them, not before.
- **The facilitator's tab puts them on the canvas**, as an edit like any other. So the scene keeps its one writer (ADR 0001), and undo, saving, and versions work as they do for any edit. A note's element has the note's id. The Room lets go of a note once that element is in the scene, which it checks itself, and stores the workshop after the scene. So a tab or a server that dies in between loses nothing and adds nothing twice.
- **Each tab keeps its person's notes until the Room confirms them**, over a lost connection too. The workshop comes with the scene on every join, and the tab then sends what the Room lacks: written meanwhile, or lost in a crash before it was stored. Each workshop has an id, so notes don't end up in the next one.
- **The state is stored in a table of its own**, `workshops`, written with the scene. It survives a restart and everyone leaving. It is not a column of `drawings`, as a wide read of that table would take it along.
- **Votes and the timer live there too.** Votes are by element id and are DOM over the canvas, like comment pins, so they are in no export. They go when the workshop ends.
- **A person is a member's id, or a secret key that a guest's browser keeps** and sends when it joins, as a connection id is public and changes on every reconnect. A seat keeps the first key it gets, and a guest without one takes no part. Neither is ever sent out, so nobody learns who wrote or voted what. An admin with access to the database can.
- **A Private drawing without a share link has no Room**, and so no workshop.
