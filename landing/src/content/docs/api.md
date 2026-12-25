---
title: REST API
description: Work with spaces, folders, and drawings from a script, with an access token.
---

Every instance has a REST API at `/api/v1`. Use it to back up drawings, put an
up-to-date diagram in your docs, or file drawings from another tool. For an AI
client, use [MCP](/docs/mcp/) instead.

The full description is on your own instance, as an OpenAPI 3.1 document:

```
https://draw.example.com/api/v1/openapi.json
```

It needs no token. API tools such as Postman, Insomnia, and client generators
read it.

## Get a token

1. Open **Settings**, then **AI assistants**.
2. Under **Access tokens**, click **New token**, name it after the script, and
   copy it. You see it only once.

A token acts as you: it sees what you see and can change what you can change.
To keep a script out of some spaces, choose **Only some spaces** when you make
the token. See [Limit a client to some
spaces](/docs/mcp/#limit-a-client-to-some-spaces).

Send it with each request:

```bash
curl https://draw.example.com/api/v1/drawings \
  -H "Authorization: Bearer $EXCALISELF_TOKEN"
```

## Endpoints

| Request | What it does |
|---|---|
| `GET /spaces` | The spaces the token can use |
| `GET /folders` | Folders, of one `space` if given |
| `POST /folders` | Make a folder |
| `POST /folders/{id}/move` | Move a folder to another shared space |
| `DELETE /folders/{id}` | Move a folder to the trash, with everything in it |
| `POST /folders/{id}/restore` | Take it out of the trash |
| `GET /drawings` | List drawings, or search them with `q` |
| `POST /drawings` | Make a drawing, blank or from a scene |
| `GET /drawings/{id}` | Name, space, folder, last edit, and link |
| `GET /drawings/{id}/scene` | The drawing as an `.excalidraw` file |
| `GET /drawings/{id}/export` | The drawing as a PNG or SVG |
| `POST /drawings/{id}/move` | Move it to a folder, or to another shared space |
| `DELETE /drawings/{id}` | Move it to the trash |
| `POST /drawings/{id}/restore` | Take it out of the trash |

A space can be given by its id or its name. A list has up to 200 items at once:
use `limit` and `offset` for more, and `total` to know when you have them all.

## Examples

Export a drawing as an SVG. If people have it open, it has their latest edits:

```bash
curl "https://draw.example.com/api/v1/drawings/$ID/export?format=svg" \
  -H "Authorization: Bearer $EXCALISELF_TOKEN" -o diagram.svg
```

Make a drawing in Team from an `.excalidraw` file:

```bash
jq -n --slurpfile scene plan.excalidraw \
  '{name: "Plan", space: "team", scene: $scene[0]}' |
  curl https://draw.example.com/api/v1/drawings \
    -H "Authorization: Bearer $EXCALISELF_TOKEN" --json @-
```

Move a drawing from Team to a space named Design. Name the space it is in now,
so a script with an old list moves nothing by mistake:

```bash
curl "https://draw.example.com/api/v1/drawings/$ID/move" \
  -H "Authorization: Bearer $EXCALISELF_TOKEN" \
  --json '{"folderId": null, "fromSpace": "team", "toSpace": "Design"}'
```

People who are only in the old space lose access at once.

## Errors

An error has a status, a `code` that stays the same across releases, and a
message for people:

```json
{ "error": { "code": "drawing_not_found", "message": "No drawing has that id." } }
```

A drawing you cannot see and one that does not exist get the same answer.

An export that takes too long to draw answers `drawing_too_heavy`. A very large
shape with a hatched or dotted fill is the usual reason.

## What it can't do

- **Change what is in a drawing.** People edit in the app, and an AI client
  [proposes a change](/docs/mcp/#change-a-drawing) that you apply. To replace a
  drawing from a script, make a new one and move the old one to the trash.
- **Move anything into or out of Private.** Move a private drawing to a shared
  space in the app.
- **Delete for good.** `DELETE` moves to the trash, where you can restore it for
  30 days.
- **Take a request over 48 MB.** A reverse proxy can have a lower limit, such as
  `client_max_body_size` in nginx.
- Comments and the Team library are not in the API. AI clients use them over
  MCP.
