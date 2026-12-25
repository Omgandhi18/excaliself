import { createEnv } from "@t3-oss/env-core"
import { z } from "zod"
import { parseGitLabHost } from "@/features/gitlab/link"

// Accepts true/false, 1/0, yes/no, on/off.
const flag = () => z.stringbool().default(false)

// Comma-separated list, trimmed, empties dropped.
const list = () =>
  z
    .string()
    .transform((value) =>
      value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    )
    .default([])

const iceUrl = z
  .string()
  .regex(/^(stun|stuns|turn|turns):\S+$/, "Expected a stun: or turn: address")

// Read up front because the flag decides the shape of the schema below.
// Empty string counts as unset, matching emptyStringAsUndefined.
const previewMode = flag().parse(process.env.PREVIEW_MODE || undefined)

export const env = createEnv({
  server: {
    // Preview runs on an in-process PGlite. Coolify may still hand it the
    // production value, which it ignores.
    DATABASE_URL: previewMode ? z.url().optional() : z.url(),
    // Preview sessions only guard dummy data, and a PR branch must not need
    // production credentials.
    BETTER_AUTH_SECRET: previewMode
      ? z.string().min(32).default("preview-only-secret-not-for-production")
      : z.string().min(32, {
          message: "BETTER_AUTH_SECRET must be at least 32 characters",
        }),
    BASE_URL: z.url().optional(),
    // Comma-separated extra origins the app also opens at, e.g.
    // "http://192.168.1.20:3000". SSO and MCP OAuth still use BASE_URL.
    TRUSTED_ORIGINS: list().pipe(
      z.array(
        z.url({ protocol: /^https?$/ }).transform((url) => new URL(url).origin),
      ),
    ),
    // These are public, exact origins. A path would silently grant more
    // access than the administrator specified.
    EMBED_ORIGINS: list().pipe(
      z.array(
        z.url({ protocol: /^https$/ }).transform((value, ctx) => {
          const url = new URL(value)
          if (
            url.username ||
            url.password ||
            url.href !== `${url.origin}/` ||
            !/^[a-z0-9.-]+$/i.test(url.hostname)
          ) {
            ctx.addIssue({
              code: "custom",
              message:
                "Expected an HTTPS origin with a DNS name or IPv4 address and optional port",
            })
            return z.NEVER
          }
          return url.origin
        }),
      ),
    ),
    PREVIEW_MODE: flag(),
    // Comma-separated host patterns a preview answers on, e.g.
    // "*.draw.example.com". Auth refuses any other host.
    PREVIEW_HOSTS: list(),
    // MCP over stdin/stdout (server/plugins/mcp-stdio.ts). It has no sign-in
    // and acts as the preview admin, so a real database must never get it.
    MCP_STDIO: previewMode
      ? flag()
      : flag().refine((on) => !on, "MCP_STDIO=true needs PREVIEW_MODE=true"),
    // Single sign-on. A provider is on when its client ID is set. See
    // https://excaliself.com/docs/single-sign-on/
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    MICROSOFT_CLIENT_ID: z.string().optional(),
    MICROSOFT_CLIENT_SECRET: z.string().optional(),
    // One tenant only: the multi-tenant values let any Microsoft account in.
    MICROSOFT_TENANT_ID: z
      .string()
      .refine(
        (id) => !["common", "organizations", "consumers"].includes(id),
        "MICROSOFT_TENANT_ID must be your own tenant ID",
      )
      .optional(),
    OIDC_ISSUER: z.url().optional(),
    OIDC_CLIENT_ID: z.string().optional(),
    OIDC_CLIENT_SECRET: z.string().optional(),
    // Button label: "Continue with <OIDC_NAME>".
    OIDC_NAME: z.string().default("SSO"),
    // Email domains whose people get an account on their first SSO sign-in.
    SSO_ALLOWED_DOMAINS: list().transform((domains) =>
      domains.map((domain) => domain.toLowerCase()),
    ),
    // Turns off email and password sign-in. Needs a provider above.
    SSO_ONLY: flag(),
    // Where the Excalidraw+ import calls the public API. Override it only to
    // test against a fake server.
    EXCALIDRAW_PLUS_API_URL: z.url().default("https://api.excalidraw.com"),
    // Image uploads per minute, per IP, in each live drawing.
    IMAGE_UPLOADS_PER_MINUTE: z.coerce.number().int().positive().default(30),
    // Megabytes one image can be. A drawing stores 20 MB of images in all.
    MAX_IMAGE_MB: z.coerce.number().int().min(1).max(20).default(4),
    // Seats in one live drawing. One is kept for its owner, so at least 2.
    LIVE_DRAWING_SEATS: z.coerce.number().int().min(2).default(25),
    // STUN and TURN servers for calls, as the JSON `RTCPeerConnection` takes:
    // [{"urls":"turn:turn.example.com:3478","username":"u","credential":"p"}]
    ICE_SERVERS: z
      .string()
      .default("[]")
      .transform((value, ctx) => {
        try {
          return JSON.parse(value)
        } catch {
          ctx.addIssue({ code: "custom", message: "Expected JSON" })
          return z.NEVER
        }
      })
      .pipe(
        z.array(
          z.strictObject({
            urls: z.union([iceUrl, z.array(iceUrl).min(1)]),
            username: z.string().optional(),
            credential: z.string().optional(),
          }),
        ),
      ),
    // AI in the editor, with the instance's own key. Without one it is hidden.
    ANTHROPIC_API_KEY: z.string().optional(),
    AI_MODEL: z.string().default("claude-opus-5-6"),
    // For each member, so one person can't run up the bill.
    AI_REQUESTS_PER_DAY: z.coerce.number().int().positive().default(50),
    // Mentions in comments are posted here: a Slack incoming webhook, or
    // another service's that takes the same body. A secret, like a password.
    SLACK_WEBHOOK_URL: z.url({ protocol: /^https?$/ }).optional(),
    // The GitLabs whose issues and merge requests show as cards, each with a
    // read-only token: "gitlab.com=glpat-1,gitlab.example.com=glpat-2". The
    // server calls no other host for them. Without it there are no cards.
    GITLAB_TOKENS: z
      .string()
      .transform((value, ctx) =>
        value
          .split(",")
          .filter((entry) => entry.trim())
          .map((entry) => {
            const host = parseGitLabHost(entry)
            if (host) return host
            // Not the entry itself: the error is logged, and it has a token.
            ctx.addIssue({
              code: "custom",
              message: "Expected host=token pairs, separated by commas",
            })
            return z.NEVER
          }),
      )
      .optional(),
  },
  clientPrefix: "VITE_",
  client: {
    VITE_APP_TITLE: z.string().min(1).optional(),
  },
  runtimeEnv: process.env,
  // Treat empty strings in .env files (e.g. `FOO=`) as missing rather than ""
  // so optional vars and defaults behave as expected.
  emptyStringAsUndefined: true,
})
