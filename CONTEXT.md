# Ubiquitous Language

## Terms

### Home
The state of the canvas area when no drawing is open. Shown inside the normal app shell (sidebar visible) — not a standalone landing page. Presents recent Drawings (with Previews) and the create action; doubles as the empty state when the user has no Drawings yet. Also the landing spot after actions that orphan the user, such as deleting the currently open Drawing or following a link to a Drawing that no longer exists.

### Recent
Drawings ordered by when they were last edited (not created, not opened). Editing a Drawing is the only thing that makes it "recent".

### Drawing
A single Excalidraw document created by a member, living in a Space, identified by id, in that Space's folder tree shown in the sidebar.

### Space
Where a Drawing or folder lives: Private, Team, or another Shared space. A folder's whole subtree is always in one Space. A member can see an item iff it is their own Private item or it is in a Shared space they are a member of, and can change it iff they also have the `edit` Space permission there; this one rule replaces every per-item ownership check.

### Private
One member's own Space. Only that member sees it. Works the way the app did before Team existed, Share links included. Every Drawing and folder made before Team is Private.

### Team
The Shared space every new member joins, unless their invite names another. Every member of Team sees every Team Drawing and folder, with no sharing step. It can be renamed, never deleted. Only Team members get the Team library and "Members of this instance" Share links.

### Space permission
What one member may do in one Shared space: `edit` (the default) or `view`. An admin sets it per member under Settings → Spaces, and on an invite. A viewer sees everything in the Space live, and can comment, star, export and follow; they change nothing else and see neither its trash nor its Share links. Being the Creator gives no extra rights. Admins always edit. Covers the whole Space, never one folder or Drawing. Not the Share link's Permission: an `edit` link lets a viewer edit that one Drawing. In code `visibleTo` / `editableBy`.

### Shared space
Any Space that is not Private: Team, or one an admin makes under Settings → Spaces for a group such as a client. An admin picks its members; admins are members of every shared space by role, with no member row. Works as Team does: always a Room (ADR 0002). Items move in from Private or from another Shared space the member is also in, never out to Private. Deleted only while empty. In code `isSharedSpace`; never shortened to "Shared", which means "has a Share link".

### Creator
The member who created a Drawing or folder. For a Private item, the only member who can see it. A Shared-space item outlives its Creator: when that member is deleted, the item stays with no Creator ("Former member").

### Canvas area
The inset region to the right of the sidebar. Shows either an open Drawing or Home.

### Create dialog
The single way a Drawing or folder is created: a command-style dialog where the user types a name and confirms. Everything is deliberately named at birth; the app never creates a Drawing on the user's behalf.

### Gallery
The app's one grid of Drawing cards (Preview, name, folder attribution, edited-ago), ordered by Recent unless a Browse toolbar re-sorts it. Home shows it capped at 8; All drawings shows it whole; later surfaces (folder pages, trash) reuse it rather than fork it.

### All drawings
The browse surface at `/drawings`: the Gallery over every Drawing the user owns, uncapped, under the Browse toolbar. Reached from Home's "View all" link.

### Browse toolbar
The Gallery's filter chrome on All drawings: on-page search (the app's only inline filter — there is no search-results page), a folder filter (All / Unfiled / one folder, picked from a searchable tree) that scopes the grid, and a sort dropdown (Last edited default / Date created / Name). Search and the folder filter compose. While Team is on, search covers both Spaces even on a page scoped to one, and each match carries a Space label; the folder filter (the page Space's folders) still narrows it. Folder pages reuse it without the folder filter.

### Preview
A non-interactive visual rendering of a Drawing's scene, shown on Gallery cards so drawings are recognizable by shape rather than name.

### Room
The live collaboration session around one shared or Team Drawing. Exists only while at least one participant (member or guest) is connected; holds the authoritative scene while live. There is at most one Room per Drawing. Guests enter through a Share link; members open a Team Drawing and enter by its id, with no link.

### Handoff
The swap of who owns a Drawing's stored data. An unshared Private Drawing is written directly by its Creator's canvas (autosave); the moment a Share link exists, or the Drawing moves to Team, the Room becomes the only writer, every tab edits through the socket, and the server refuses direct writes. Stopping sharing hands a Private Drawing back. A Team Drawing never hands back to a solo writer: it is always a Room, a Room of one when only one member has it open (ADR 0002). Both directions flush before they let go, so no edit lives only in the writer being retired.

### Share link
The one live link a Drawing can have (`/share/<token>`), minted and managed by the owner from the Share dialog. "Shared" is derived — a Drawing is shared iff its link exists; stopping sharing deletes it, regenerating replaces the token (old URL dies). Carries an Audience: `members` (any signed-in member of this instance, the default) or `anyone` (no account needed). Carries a Permission: `edit` (the default) or `view`, which seats its visitors read-only; a member who can edit the Drawing (its Creator while Private, or a member with the `edit` Space permission) edits on either. Changing it sends the link's visitors to rejoin under the new one. A link whose token, Audience, or Drawing no longer checks out is dead — every dead link looks identical, revealing nothing about whether the Drawing exists.

### Participant
One socket connected to a Room, as everyone else in it sees it: a display name, an assigned cursor color, and whether it belongs to a member or a guest. Identified by a Connection id, never by a userId — a member's account never crosses the wire to a guest. A member's name comes from their session and cannot be set from the client; a guest's is a pseudonym it generates and keeps in its own browser.

### Connection id
The random id a socket is given when it joins a Room, and the only handle other Participants have on it. Ephemeral by design (spec §4.4): reconnecting produces a new one, so it is not an identity that can be tracked or blocked — abuse limits key on IP instead.

### Heartbeat
A tiny frame each Participant sends every ~25 s, and the answer the server sends back. It exists to be traffic: a Room where everyone is reading rather than drawing is a live session, and without it a reverse proxy's idle timeout would close the sockets out from under it. The answer is the second half — a Participant whose heartbeat goes unanswered treats its Connection as dead even though the socket still claims to be open, which is the only way a connection that died without saying so is ever noticed.

### Reconnecting
The state of a Participant whose socket has dropped: the canvas stays live and editable, edits keep landing locally, and the client dials the Room again on a jittered backoff, indefinitely. Announced by one quiet indicator with no retry button: the rejoin merges what was drawn during the outage with whatever the Room has. Until then those edits exist only in the tab, so the indicator says when there are Unsaved edits. Two answers end it instead of another dial — the Share link is dead, or the session ended. When the Room is full, the client keeps dialing for a seat, but the canvas is read-only until it gets one.

### Unsaved edit
A change this tab made in a live Drawing that the Room has not acknowledged. Sending proves nothing, as a stalled connection accepts frames too; only the Room's answer (`SCENE_ACK`) does. A change that a merge or a repair makes is not an edit. Leaving with one asks first, in a Room as in a Private Drawing.

### Following
A one-way arrangement between two Participants in a Room: the follower's canvas rides along with the followed Participant's viewport, marked by a ring in that Participant's color and a chip naming them. Started by clicking their avatar, ended by clicking the chip, their avatar, panning or zooming, or by them leaving. Nobody can be made to follow, and being followed changes nothing about what the followed Participant can do — only that their viewport is relayed to whoever is watching.

### Version
An earlier scene of a Drawing, kept in its version history: the one from before an editing break, a checkpoint of a long session, or the one a restore replaced. Taken by the Drawing's one writer just before it writes over that scene, and before a restore. Restoring puts it on the member's canvas as their own edit, which that writer carries, as with a Proposal (ADR 0003). Only those who can edit the Drawing see its Versions. The history belongs to the Drawing: it moves with it, and a copy starts without one.

### Template
A Drawing's scene and images, saved to start new Drawings from. Belongs to one Space, the one of the Drawing it was saved from, and follows its Permission: whoever sees the Space can start from it, whoever can edit there can save and delete. A snapshot, not a Drawing: it is in no list, search, or API, never changes, and has no trash. A Drawing made from it keeps no tie to it.

### Drawing link
A link on an element that goes to another Drawing. It holds the Drawing's id and never its title, as everyone who sees the element can read it, guests included; names are looked up for each member among the Drawings they can see. A *backlink* is the same link seen from its target. Backlinks come from the ids each scene writer stores next to the scene, so they follow the scene and need no upkeep on a rename, a move, or the trash.

### GitLab card
An element on a Drawing that shows a GitLab issue or merge request. The scene holds its link only; the title, state, and assignees are fetched for each viewer with the instance's own token and never stored. As that token can read what a viewer can't, only Team members get them. Everyone else, guests included, sees a closed card.

### Slide
A frame of a Drawing, seen as one page of its deck. Every frame is one. Its order, its skip mark, and its speaker notes are stored on the frame, so they travel with the Drawing (ADR 0004).

### Live presentation
A Participant showing the Drawing's Slides to its Room, one at a time. At most one per Room, and only from a seat that can edit. The others are told and choose to watch; like Following, nobody can be made to. Without it, a presentation is the presenter's own screen only.

### Call
The Participants of a Room who talk or share a screen with each other, at most 6. Joining is a click, muted. Their browsers connect to each other directly; the Room keeps who is in it and passes their signals on (ADR 0005). Open to members, and to guests whose Share link lets them edit.

### Workshop
A session in a Room with a timer, Hidden notes, and dot votes, led by one Facilitator: the member who started it, or one who took over while they were away. At most one per Drawing. It is stored with the Drawing and outlives its Participants, until someone ends it. Members take part, and guests whose Share link lets them edit; others watch.

### Hidden note
What someone writes in a Workshop for the Facilitator to reveal. Until then only its author gets it from the Room; the others, the Facilitator included, get a count. It is not in the scene, so nothing that reads a Drawing can show it (ADR 0006). Revealed, it becomes a sticky note on the canvas that doesn't say who wrote it.

### Live badge
What a member sees on a Drawing they can see that has a Room with someone *else* in it — any Team Drawing, or a Private one they created: a stack of Participant avatars on the Gallery card, a count on the sidebar row. Their own connections never count, so a Drawing they alone have open wears no badge. Ambient rather than exact — it trails joins and leaves by a moment, or by up to half a minute while the tab's lists socket is down, and it is not a control: clicking a badged card just opens the Drawing, which joins the Room.

### Scene image
An image on a Drawing's canvas, stored as bytes under a content-addressed file id that the image element on the scene points at. Bytes and elements travel separately in a Room: the element syncs like any other element, while the bytes go over a room-scoped HTTP endpoint the same Share link opens. A canvas opens on the scene alone and then fetches its images' bytes, in a Room or not. An image is *saved* once its bytes are stored — which is the signal other Participants use to fetch them — *pending* until then, and *errored* when the store refused it (too large, or too many uploads), in which case nobody fetches it and everyone sees a placeholder.

### Team library
The instance's one set of reusable shapes and icons, shown in the editor's Library panel in every Drawing, Private or Team. Every Team member sees the same items, stored on the server, and those who can edit in Team change them; a member's add or remove reaches teammates' open editors live. Guests on a Share link, and members outside Team, neither see nor change it. Shown in every Drawing, whatever its Space.

### Access token
A secret a member makes under Settings so their own AI client can use the instance over MCP (`/api/mcp`), or their own script over the REST API (`/api/v1`). It acts as that member under the same Space rule, narrowed to the Spaces the member picked when they made it, if any (Private is one of the choices; the pick is fixed): it can find, read, create, export, and trash Drawings, create folders, move Drawings between folders of one Space, and move Drawings and folders between Shared spaces, never into or out of Private. A move between Spaces takes two calls: a preview that moves nothing and warns who loses and gains access, then a confirm naming both Space ids, which fails if the item moved in between; the client asks the member in between. Over the REST API it is one call that names both Spaces, as the member wrote the script; Comments, Proposals, and the Team library are MCP only. It never writes a Drawing's scene: it makes a Proposal, which only the member's Apply writes. It can read and write Comments directly, marked with its name. It never deletes anything for good. Shown once, when made. Revoking it, or deleting its member, ends it at once. Not a Share link: it opens no Room and has no Audience.

### Connected app
An AI client, such as a Claude.ai connector, that a member let in through OAuth instead of an Access token: the client asks, the member signs in and clicks Allow. Same access and same limits as an Access token; the member picks its Spaces on the consent page. Listed beside the tokens in Settings, where the member disconnects it; disconnecting, or deleting its member, ends it at once.

### AI tools
Excalidraw's "Text to diagram" and "Wireframe to code" in the editor, answered by this instance's server with the instance's own API key. Hidden while there is no key. For members who can edit the Drawing, each with a daily number of requests. What they make lands on the member's canvas as their own edit. Not an AI client: those connect from outside, with an Access token or as a Connected app, and make Proposals.

### Proposal
A change to a Drawing's scene that an AI client asks for (Access token or Connected app): elements to add, change, or remove. It changes nothing by itself. Only the member the client acts as sees it, as a card on the Drawing in each of their tabs, and they Apply or Discard it. Apply puts it on that tab's canvas as the member's own edit, so the Drawing's one writer (its Room, or autosave) carries it and undo takes it back (ADR 0003). It goes stale if an element it changes moved on before the Apply, and expires after 30 minutes. A new Proposal for the same Drawing replaces the member's open one. Held in memory, so a restart drops it.

### Comment thread
A conversation pinned to one Anchor on one Drawing: open or resolved. Exists while it holds at least one Comment. Lives beside the scene, never in it, so it never touches the Room, autosave, undo, exports, or the `.excalidraw` file. Whoever can see the Drawing can read, start, reply to, resolve, and reopen its threads; guests on a Share link see none.

### Comment
One plain-text message in a Comment thread, by one member (or their AI client, shown as "via" its name). The first one opens the thread. Only its author edits or deletes it.

### Mention
A member's name after "@" in a Comment, when that member can see the Drawing; anyone else's name there is just text. It is the text that counts, so an AI client's comment can mention too. Notifies the member once, and shows in their list of Mentions while they can see the Drawing. Can also be posted to one Slack channel of the instance, which is told a Drawing's name and the Comment's text only for Drawings in Team.

### Anchor
Where a Comment thread's Pin sits: a canvas point, or an element plus a spot on it, as a fraction of its box. An element Anchor follows the element as it moves, resizes, and rotates.

### Pin
A Comment thread's marker over the canvas. DOM, not a scene element. Resolved threads' Pins are hidden unless "Show resolved" is on.

### Detached
A Comment thread whose Anchor element was deleted. Its Pin stays where the element was, and re-attaches if the element comes back by undo.
