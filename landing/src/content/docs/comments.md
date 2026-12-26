---
title: Comments
description: Pin comment threads to a drawing, reply, resolve them, and mention teammates in the app and in Slack.
---

Members leave comments pinned to a spot on a drawing. Others reply in the
thread, and resolve it when it is done.

## Add a comment

1. Click **Comments** in the top-right corner of the drawing. On a phone or
   in a narrow window, open the main menu and click **Comments**.
2. Click **Add comment**. The cursor turns into a comment pin. On a phone, the
   panel closes to free the canvas. Click a spot on the canvas.
3. Write your comment and press **Enter**. **Shift+Enter** adds a new line.

To skip the panel, press **C** on the canvas, or choose **Add comment** in
the command palette (**⌘K** or **Ctrl+K**). Then click a spot. **Esc**
cancels.

A comment on a shape stays on that shape when someone moves, resizes, or
rotates it. A comment on an empty part of the canvas stays on that spot.

If someone deletes the shape, the comment stays where the shape was, marked
**Shape deleted**. If they undo the delete, the comment goes back on the
shape.

## Read and reply

- Every member who can see the drawing sees its comment pins: every member
  for a Team drawing, only you for a Private one.
- Click a pin to open its thread and reply.
- The **Comments** panel lists every thread. Click one to move the canvas to
  it. On a phone, the panel closes to show it.
- New comments, replies, and resolves show up live in every open tab.
- A dot marks a thread with comments you have not read. The **Comments**
  button counts them, on a phone the menu button.
- You can edit or delete your own comments. A thread goes away when its last
  comment is deleted.

## Mention someone

Type **@** in a comment and pick a member, or type their full name after it.
They get a notice at once in every open tab, and a number next to **Mentions**
in the sidebar until they read it.

- You can mention any member who can see the drawing, and nobody else. A
  Private drawing has nobody to mention.
- **Mentions** lists the last 50 comments that mention you. Click one to open
  the drawing at that comment. If you can no longer see a drawing, or it is in
  the trash, its mentions are hidden.
- To mention someone later, edit your comment and add them. Members you
  mentioned before are not told again.
- If two members have the same name, the comment mentions both.
- Comments from an [AI client](/docs/mcp/) can mention members too.

## Slack

The person who runs the instance can also send mentions to a Slack channel. It
is off until you set a webhook.

1. In Slack, create an app for your workspace, turn on **Incoming Webhooks**,
   and add one for the channel. Slack's
   [guide](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/)
   shows each step.
2. Set its address as `SLACK_WEBHOOK_URL` in `.env` (or in your host's
   settings), and recreate the app container.

Each comment that mentions someone posts one message with a link to it. The link
needs [`BASE_URL`](/docs/environment/): without it, the message has none. Only
mentions are posted, not every comment.

The channel can have readers who can't see the drawing. So for a drawing in
**Team** the message has the drawing's name and the start of the comment, and
for one in another shared space it only says who mentioned whom. The link opens
for members who can see the drawing.

The webhook address is a secret: anyone who has it can post in the channel. It
stays on the server, and the app never logs or shows it. If Slack does not
answer, the app writes a line to its log and does not try again. The member
still sees the mention in the app.

## Resolve

Click the check mark on a thread to resolve it. Resolved threads are hidden
on the canvas. Turn on **Show resolved** in the panel to see them. To reply to
a resolved thread, reopen it first.

## Good to know

- Comments are not part of the drawing: image exports and `.excalidraw` files
  do not include them.
- A drawing in the trash keeps its comments, read-only. Restoring it brings
  them back. Deleting it for good deletes them.
- When a member is deleted, their comments on Team drawings stay, shown as
  **Former member**.
- Guests on a share link do not see comments.
- An AI client can read and write comments. See
  [Connect an AI client](/docs/mcp/#tools).
- A comment can be up to 2000 characters, as plain text. Web addresses become
  links.
