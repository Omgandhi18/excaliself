---
title: Workshops
description: Run a session in a live drawing with a shared timer, hidden notes, and dot voting.
---

In a [live drawing](/docs/sharing/) you can run a workshop: everyone writes notes
that stay hidden until you reveal them, votes with dots, and sees the same timer.

## Start a workshop

Open the main menu of a drawing in Team, in another shared space, or with a
share link, and choose **Start a workshop**. A bar appears at the top for
everyone in the drawing. You are the facilitator, and only you have the controls.

If you leave, the workshop goes on. Another member who can edit can click
**Take over** while you are away.

## Hidden notes

1. Everyone clicks **My notes**, writes a note, and presses **Enter**. You can
   add up to 50 notes and remove your own.
2. The facilitator sees how many notes there are, but not what they say.
3. The facilitator clicks **Reveal notes**. They appear as sticky notes below
   the rest of the drawing, in a random order, and do not say who wrote them.

Until then a note is only on the server and in the browser of the person who
wrote it. The server does not send it to anyone else, the facilitator included.
It is not in the drawing, so it is not in exports, the version history, the
[API](/docs/api/), or what an [AI client](/docs/mcp/) reads. The person who runs
the server can still find it in the database.

After the reveal they are normal sticky notes, and anyone who can edit can move
and change them.

## Dot voting

1. The facilitator clicks **Start a vote** and picks how many votes each person
   gets.
2. Sticky notes, pictures, and shapes with text get a dot. Click it to vote. You
   can give one of them more than one vote. The minus takes a vote back.
3. **Close the vote** keeps the result on the canvas and stops the voting. A new
   vote starts from zero.

Everyone sees the totals live. Nobody sees who voted for what.

## Timer

The facilitator clicks **Timer** and picks a time. **+1 min** adds a minute. At
the end the timer says **Time's up**. It does not stop anyone from writing or
voting.

## Who can take part

- Members, also those who can only view the space, and guests on a link that
  lets them edit.
- Guests on a view-only link see the timer and the votes, and can't write or
  vote.

## If the connection drops

The bar and the note you are writing stay. You can go on writing notes: they are
marked **Not sent yet**, and go out when the connection is back. If a note can't
be delivered, because the workshop ended meanwhile, the app shows you its text.

## Good to know

- **End workshop** clears the votes and deletes notes that were not revealed.
  Votes are not part of the drawing, so write down the result first, or take a
  screenshot.
- The workshop is saved with the drawing. It is still there when everyone left
  and came back, until someone ends it.
- A guest gets their own notes and votes back when they reload, in the same
  browser.
- One workshop runs in a drawing at a time.
- A Private drawing needs a share link for a workshop. If you stop sharing it,
  the workshop disappears for everyone, you included. The app asks first. Hidden
  notes and votes are kept, and are back when you share the drawing again.
