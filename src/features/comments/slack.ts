// Slack's incoming webhooks. The URL is a password: anyone who has it can post
// in the channel. It comes from the environment, and is never logged, stored,
// or sent to a browser.

const TIMEOUT_MS = 5_000

/** Slack reads only these three as its own. Without them no text can ping a channel. */
export const slackEscape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/** Posts once. A failure goes to the log and nowhere else. */
export async function postToSlack(webhook: string, text: string) {
  try {
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok)
      console.error(`[slack] the webhook answered ${response.status}`)
  } catch (error) {
    // Only the kind: an error of fetch can hold the URL.
    console.error(
      `[slack] the webhook can't be reached (${error instanceof Error ? error.name : "unknown"})`,
    )
  }
}
