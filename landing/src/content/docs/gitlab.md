---
title: GitLab cards
description: Paste a GitLab issue or merge request link to see its title, state, and assignees on the canvas.
---

Paste a link to a GitLab issue or merge request on the canvas, and it becomes a
card with the title, the state, and who it is assigned to. Click the link icon
on the card to open it in GitLab.

Cards are off until the person who runs the instance connects a GitLab. Until
then a link is pasted as text, as before.

## Turn it on

1. In GitLab, make an access token that can only read: scope `read_api`, and for
   a group or project token the **Reporter** role. Use a token of a group or a
   project if you can. A personal token reads everything its owner can.
2. Set `GITLAB_TOKENS` in `.env` (or in your host's settings), and recreate the
   app container.

   ```bash
   GITLAB_TOKENS=gitlab.com=glpat-aaa,gitlab.example.com=glpat-bbb
   ```

Each entry is a host and its token. List your own GitLab next to `gitlab.com`,
with the port if it has one. A host without a token, such as `gitlab.com` alone,
shows public projects only. Write `http://` before a host that has no HTTPS.

This list is also the only list of hosts the server calls. A link to any other
GitLab makes a card that says it isn't connected.

## Who sees a card

Everyone reads GitLab through the instance's token, whatever they can open in
GitLab themselves. So choose a token whose issues the whole team may see.

- **Members of Team** see the title, the state, and the assignees.
- **Guests on a share link**, and members who are only in other shared spaces,
  see a closed card. The server does not send them the details.

The link itself is part of the drawing, with the project's path and the number,
and everyone who can open the drawing can read it. The title, state, and
assignees are never stored in the drawing. They are not in exports, search, the
version history, or what an AI client reads.

## Good to know

- A card refreshes every 2 minutes while the drawing is open, and when you come
  back to the tab. The server asks GitLab about one item at most once a minute.
- **Not found** can mean that the item is deleted, or that the token can't read
  the project. GitLab does not say which.
- Issues and merge requests of a project work. Epics, commits, and pipelines
  don't.
- A GitLab under a path, such as `example.com/gitlab`, is not supported.
- To change where a card points, select it and edit its link with **⌘K** or
  **Ctrl+K**.
- The token stays on the server. The app does not send it to browsers, store it
  in the database, or write it to the log.
