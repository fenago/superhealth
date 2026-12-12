import AppIntents

/// Siri, Spotlight, Shortcuts and the Action Button. Every phrase must include \(.applicationName).
/// At most 10 App Shortcuts per app.
struct AppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: AskSuperHealthIntent(),
      phrases: ["Ask \(.applicationName)", "Ask \(.applicationName) a question", "Talk to \(.applicationName)"],
      shortTitle: "Ask a question",
      systemImageName: "mic.fill"
    )
    AppShortcut(
      intent: TalkWithDoctorIntent(),
      phrases: ["Talk with my doctor in \(.applicationName)", "Translate with \(.applicationName)"],
      shortTitle: "Talk with my doctor",
      systemImageName: "bubble.left.and.bubble.right.fill"
    )
    AppShortcut(
      intent: EmergencyCardIntent(),
      phrases: ["Show my emergency card in \(.applicationName)", "\(.applicationName) emergency card"],
      shortTitle: "Emergency card",
      systemImageName: "cross.case.fill"
    )
    AppShortcut(
      intent: PillScanIntent(),
      phrases: ["Scan a pill bottle with \(.applicationName)", "Add a medicine in \(.applicationName)"],
      shortTitle: "Scan a pill bottle",
      systemImageName: "pills.fill"
    )
    AppShortcut(
      intent: PulseIntent(),
      phrases: ["Check my pulse with \(.applicationName)", "Check my heart rate with \(.applicationName)"],
      shortTitle: "Check my pulse",
      systemImageName: "heart.fill"
    )
    AppShortcut(
      intent: WalkTestIntent(),
      phrases: ["Start a walk test in \(.applicationName)"],
      shortTitle: "Walk test",
      systemImageName: "figure.walk"
    )
    AppShortcut(
      intent: CheckInIntent(),
      phrases: ["Check in with \(.applicationName)", "Tell \(.applicationName) about my day"],
      shortTitle: "Daily check-in",
      systemImageName: "sun.max.fill"
    )
    AppShortcut(
      intent: MagicSnapIntent(),
      phrases: ["Magic Snap in \(.applicationName)", "Scan something with \(.applicationName)"],
      shortTitle: "Magic Snap",
      systemImageName: "camera.viewfinder"
    )
  }
}
