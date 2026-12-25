import { createFileRoute } from "@tanstack/react-router"
import { MentionsPage } from "./-components/MentionsPage"

export const Route = createFileRoute("/_app/mentions")({
  component: MentionsPage,
})
