# Calls are a mesh, set up over the Room's socket

People in a Room can talk and share a screen. Each browser in the call connects to every other one with WebRTC. The Room only keeps who is in the call and passes on what two browsers need to find each other (`SIGNAL`), over the socket that is already there.

We chose this over a media server (an SFU) because it adds nothing to run: the app stays one container and a database. The price is that each person uploads their voice and screen once per other person, so a call has at most 6 people.

## Consequences

- **The server gets no media.** It can't record, mix, or moderate a call. Ending one means taking the person's seat.
- **Call state is Room state in memory**, like a live presentation (ADR 0004). It goes with the roster, so a leave, an eviction, or a restart ends it with no message of its own. After an outage the tab joins again as it was.
- **Members can join, and guests whose link lets them edit.** A view-only link can be public, and its visitors could listen in unseen. A member who can only view the space may join, as they may comment. The Room decides this; the button only follows.
- **Joining sends nothing.** The microphone is asked for when it is turned on, and its track is stopped when it is turned off, so the browser's own indicator is right. Every way out of a Room stops both tracks.
- **No STUN server by default.** The app sends its visitors to no third party (it even serves its own fonts), so between networks a call needs `ICE_SERVERS`. A TURN password reaches everyone in a call, and only them: it is in `CALL_JOINED`, not in a page or the roster.
- **People in a call can learn each other's IP address.** That comes with a direct connection. The docs say so.
- Both sides may offer at any time ("perfect negotiation"). Turning a microphone on and off swaps the track on one sender, so it needs no new offer.
