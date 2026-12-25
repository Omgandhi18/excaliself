---
title: AI in the editor
description: Turn a description into a diagram, and a wireframe into a web page or a mobile screen, with your own Anthropic API key.
---

Three AI tools are built into the editor. They are off, and hidden, until the
person who runs the instance adds an API key.

This is separate from [connecting an AI client](/docs/mcp/), such as Claude,
which needs no key on the instance.

## Turn it on

1. Make an API key in the [Claude Console](https://platform.claude.com/). Set a
   monthly spend limit there too.
2. Set it as `ANTHROPIC_API_KEY` in `.env` (or in your host's settings), and
   recreate the app container.

| Variable | Default | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Turns the AI tools on. Everyone's requests are billed to it |
| `AI_MODEL` | `claude-opus-5-6` | The model that answers. `claude-sonnet-5-6` costs about half |
| `AI_REQUESTS_PER_DAY` | `50` | Requests each member can make in a day (UTC) |

`AI_MODEL` takes a Claude model from version 4.6 on. The default needs an
Anthropic organization with standard data retention: with zero data retention,
use `claude-opus-5-5`.

The key stays on the server. The app does not send it to browsers, store it in
the database, or write it to the log.

## Text to diagram

1. Open the extra tools at the end of the toolbar and choose **Text to
   diagram**.
2. Describe the diagram, and press **Enter**.
3. Look at the preview. Ask for changes in the same chat, or click **Insert**.

It can draw flowcharts, sequence, class, entity-relationship, and state
diagrams, Gantt charts, quadrant charts, and timelines. The shapes on the
canvas are normal shapes, and undo takes them away again.

The dialog shows how many requests you have left today. A chat stays until you
leave the drawing.

## Wireframe to code

1. Sketch a screen on the canvas.
2. Select its shapes, open the extra tools, and choose **Wireframe to code**.
   Or draw the AI frame it gives you around them, and click the button on the
   frame.
3. The page appears next to the wireframe. Click it to try it out.

Write what the sketch can't show as a note beside it, such as "blue buttons" or
"opens the menu". If the sketch is already in a normal frame, draw the AI frame
around that frame.

To get the code, select the page and use its copy button.

The page is part of the drawing: everyone who opens the drawing can use it. It
runs in a sandboxed frame with an origin of its own. It cannot read the app,
its cookies, or your session. Treat it as a prototype, and read the code before
you use it elsewhere.

## Wireframe to mobile code

1. Select a wireframe on the canvas: its shapes, or the frame around it. With
   nothing selected, the whole canvas is used.
2. Open the main menu and choose **Wireframe to mobile code**.
3. Pick **SwiftUI**, **React Native**, or **Jetpack Compose**, and click
   **Write code**.
4. **Copy** the code, or **Download** it as one `.swift`, `.tsx`, or `.kt` file.

The dialog shows the picture that is sent. Notes in the sketch work as above.

There is no preview, because a browser can't run these. The code has one main
view, `WireframeScreen`, and uses only the platform's own libraries: SwiftUI for
iOS 17 or later, React Native without other packages, or Compose with
Material 3. Nobody has compiled it: open it in Xcode, your React Native project,
or Android Studio, and read it before you use it.

The code is not saved in the drawing. It stays in the dialog, one per platform,
until you select another wireframe or leave the drawing.

## Good to know

- Only members who can edit the drawing see the tools. Guests on a share link
  do not.
- **What leaves your server:** for a diagram, your messages in that chat. For a
  page or a mobile screen, a picture of the wireframe and the text in it. They
  go to Anthropic when you ask, and never before. The rest of the drawing stays.
- Each request counts from when the model starts on it, also if you close the
  dialog, the model declines, or the answer is too long. A request does not count
  when the AI service is busy or can't be reached.
- If the model declines a request by its safety check, another Claude model
  answers when it can. That answer is billed at that model's price.
- The answer comes as a stream. Behind a proxy that buffers, it arrives all at
  once.
