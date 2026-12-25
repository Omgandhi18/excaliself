import { and, eq, gt, lt, or, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { aiUsage } from "@/db/schema"

const dayOf = (now: Date) => now.toISOString().slice(0, 10)

/**
 * Takes one of the member's requests for today. Returns how many are left, or
 * null when there was none to take. One statement, so requests sent at once
 * can't pass the limit together.
 */
export async function spendRequest(
  db: Db,
  userId: string,
  limit: number,
  now = new Date(),
): Promise<number | null> {
  const day = dayOf(now)
  const [row] = await db
    .insert(aiUsage)
    .values({ userId, day, count: 1 })
    .onConflictDoUpdate({
      target: aiUsage.userId,
      set: {
        day,
        count: sql`case when ${aiUsage.day} = ${day} then ${aiUsage.count} + 1 else 1 end`,
      },
      setWhere: or(sql`${aiUsage.day} <> ${day}`, lt(aiUsage.count, limit)),
    })
    .returning({ count: aiUsage.count })
  return row ? limit - row.count : null
}

/** Gives back a request that the service never worked on. */
export async function refundRequest(
  db: Db,
  userId: string,
  now = new Date(),
): Promise<void> {
  await db
    .update(aiUsage)
    .set({ count: sql`${aiUsage.count} - 1` })
    .where(
      and(
        eq(aiUsage.userId, userId),
        eq(aiUsage.day, dayOf(now)),
        gt(aiUsage.count, 0),
      ),
    )
}
