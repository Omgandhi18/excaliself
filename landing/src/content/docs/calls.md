---
title: Calls and screen sharing
description: Talk and share a screen with the people in a live drawing, straight from browser to browser.
---

In a [live drawing](/docs/sharing/), the people who have it open can talk and
share a screen. Nothing needs to be installed, and no media server is needed:
voices and screens go straight from browser to browser.

## Join a call

Click the phone in the bottom-right corner of the drawing. On a phone, open the
main menu and choose **Start a call**. When a call is on, the button shows
how many people are in it.

- You join **muted**, and your browser does not ask for the microphone. It does
  when you first turn the microphone on.
- When you turn it off, the app lets go of the microphone, so your browser's
  recording light goes out too.
- The bar at the bottom shows who is in the call, and whose microphone is on.
- If your connection drops, you are back in the call when it returns.
- Leaving the call or the drawing turns off your microphone and your screen.

## Share a screen

Click the screen button in the call bar, and pick a tab, a window, or a screen.
The others see it in a corner of the drawing and can make it larger. One person
can share at a time. Sound from the screen is not shared.

## Who can join

| | Can join |
|---|---|
| Members | Yes, also those who can only view the drawing |
| Guests on a **Can edit** link | Yes |
| Guests on a **Can view** link | No, and they cannot listen |

A **Can view** link is often posted where anyone can find it, so its guests stay
out.

## Up to 6 people

Everyone sends their voice and screen to each other person. With more people,
that is more than a usual home connection can send. The seventh person gets a
message that says so. Everyone else in the drawing can still draw, up to the
[number of seats](/docs/sharing/#limits).

## Set it up

Two things decide whether calls work on your instance:

- **HTTPS.** Browsers give a page the microphone or the screen only over HTTPS
  (or on `localhost`). Without it, people can join and listen, but not talk.
- **A way through the network.** On one office or home network, calls work
  without any setup. Between networks, browsers need a **STUN** server to find
  each other, and behind strict firewalls a **TURN** server to pass the call on.

The app sets no STUN server by default, because it never sends your visitors to
a third party without your say. Set `ICE_SERVERS` to the ones you want to use,
as JSON, and recreate the app container:

```dotenv
# A public STUN server. It sees the IP address of the people in a call.
ICE_SERVERS=[{"urls":"stun:stun.l.google.com:19302"}]

# Your own TURN server, such as coturn. It does STUN too.
ICE_SERVERS=[{"urls":["turn:turn.example.com:3478","turns:turn.example.com:5349?transport=tcp"],"username":"excaliself","credential":"a-long-password"}]
```

A TURN server passes on the voices and screens it cannot connect directly, still
encrypted, so it needs bandwidth. Give it a password of its own: browsers need
it, so everyone who can join a call can read it.

If someone shows a warning sign in the call bar, their network and yours cannot
reach each other. That is what a TURN server is for.

## Privacy

- Voices and screens are encrypted between browsers. The server sees who is in
  the call and helps the browsers find each other, but gets no sound or picture.
  Nothing is recorded.
- A direct connection means that **people in a call can find out each other's IP
  address**. This includes guests on a **Can edit** link.
