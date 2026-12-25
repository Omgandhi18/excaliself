// What "Wireframe to mobile code" can write, shared by the dialog and the prompt.

export const MOBILE_TARGETS = ["swiftui", "react-native", "compose"] as const
export type MobileTarget = (typeof MOBILE_TARGETS)[number]

/** What the main view is called in every target, and so its file. */
export const SCREEN_NAME = "WireframeScreen"

/** Product names, so not translated. */
export const MOBILE_TARGET_INFO: Record<
  MobileTarget,
  { label: string; fileName: string }
> = {
  swiftui: { label: "SwiftUI", fileName: `${SCREEN_NAME}.swift` },
  "react-native": { label: "React Native", fileName: `${SCREEN_NAME}.tsx` },
  compose: { label: "Jetpack Compose", fileName: `${SCREEN_NAME}.kt` },
}
