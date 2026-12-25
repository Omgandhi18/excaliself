import { useQuery } from "@tanstack/react-query"
import { Link, useMatchRoute } from "@tanstack/react-router"
import { AtSign, House, LayoutGrid, type LucideIcon } from "lucide-react"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { mentionsQueryOptions } from "@/features/comments/queries"
import type { SpaceSearch } from "@/features/spaces/browse"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useActiveSpace } from "../ActiveSpace"

const items = [
  { to: "/draw", label: m.sidebar_home, icon: House },
  { to: "/drawings", label: m.sidebar_all_drawings, icon: LayoutGrid },
] as const

/** Home and All drawings, scoped to the sidebar's active space, and Mentions. */
export function SidebarNav() {
  const { activeSpace } = useActiveSpace()
  const { data: unread = 0 } = useQuery({
    ...mentionsQueryOptions(),
    select: (mentions) => mentions.filter((mention) => mention.unread).length,
  })
  return (
    <SidebarMenu className="gap-0 px-2 pt-1 pb-1">
      {items.map(({ to, label, icon }) => (
        <SidebarNavItem
          key={to}
          to={to}
          search={activeSpace ? { space: activeSpace } : undefined}
          label={label()}
          icon={icon}
        />
      ))}
      {/* A solo instance has nobody to mention. */}
      {activeSpace && (
        <SidebarNavItem
          to="/mentions"
          label={m.mentions_title()}
          icon={AtSign}
          count={unread}
        />
      )}
    </SidebarMenu>
  )
}

/** One fixed-nav row — also used for the pinned Trash entry (spec §2.3). */
export function SidebarNavItem({
  to,
  search,
  label,
  icon: Icon,
  count = 0,
}: {
  to: string
  search?: SpaceSearch
  label: string
  icon: LucideIcon
  /** New things behind it; shown unless 0. */
  count?: number
}) {
  const matchRoute = useMatchRoute()
  const isActive = matchRoute({ to }) !== false

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        render={<Link to={to} search={search} />}
        isActive={isActive}
        className={cn(
          "h-auto cursor-pointer gap-1.5 px-2 py-1.5 text-[13px] [&>svg]:size-auto",
          "data-[active=true]:bg-iris-muted data-[active=true]:font-medium data-[active=true]:text-iris-strong data-[active=true]:shadow-row-active",
        )}
      >
        <Icon
          className={cn(
            "h-3.25! w-3.25! shrink-0 transition-colors",
            isActive ? "text-iris" : "text-muted-foreground/60",
          )}
        />
        <span className="truncate transition-colors">{label}</span>
        {count > 0 && (
          <span className="ml-auto rounded-full bg-iris px-1.5 text-[11px] leading-4 font-medium text-white tabular-nums">
            {count}
          </span>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
