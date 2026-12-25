import { type SQL, sql } from "drizzle-orm"
import type { PgColumn } from "drizzle-orm/pg-core"

/**
 * A column with its table's name, for a subquery that means a column of the
 * query around it. In a select from one table Drizzle leaves the names of
 * tables out, and Postgres then takes the subquery's own column of that name.
 */
export const qualified = (column: PgColumn): SQL =>
  sql`${column.table}.${sql.identifier(column.name)}`
