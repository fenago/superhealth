import AppIntents
internal import ExpoAppIntents

/// Each intent opens Super Health on the right screen. JavaScript reads the "open" invocation
/// (see src/lib/shortcuts.ts) and routes to the screen.
struct AskSuperHealthIntent: AppIntent {
  static let title: LocalizedStringResource = "Ask Super Health"
  static let description = IntentDescription("Ask your private health helper a question.")
  static let openAppWhenRun: Bool = true

  @Parameter(title: "Question", requestValueDialog: IntentDialog("What would you like to ask?"))
  var question: String

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "open", params: ["route": "chat", "q": .string(question)])
    return .result()
  }
}

struct TalkWithDoctorIntent: AppIntent {
  static let title: LocalizedStringResource = "Talk with my doctor"
  static let description = IntentDescription("Open the two-way translator for a doctor visit.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "open", params: ["route": "translate"])
    return .result()
  }
}

struct WalkTestIntent: AppIntent {
  static let title: LocalizedStringResource = "Start a walk test"
  static let description = IntentDescription("Start the 6-minute walk test.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "open", params: ["route": "walk-test"])
    return .result()
  }
}

struct PillScanIntent: AppIntent {
  static let title: LocalizedStringResource = "Scan a pill bottle"
  static let description = IntentDescription("Add a medicine by photographing its bottle.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "open", params: ["route": "pill-scan"])
    return .result()
  }
}

struct EmergencyCardIntent: AppIntent {
  static let title: LocalizedStringResource = "Show my emergency card"
  static let description = IntentDescription("Show medicines, allergies and emergency contact.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "open", params: ["route": "emergency"])
    return .result()
  }
}

struct PulseIntent: AppIntent {
  static let title: LocalizedStringResource = "Check my pulse"
  static let description = IntentDescription("Measure your heart rate with the camera and flashlight.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "open", params: ["route": "pulse"])
    return .result()
  }
}

struct CheckInIntent: AppIntent {
  static let title: LocalizedStringResource = "Daily check-in"
  static let description = IntentDescription("Tell Super Health how your day went.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "open", params: ["route": "checkin"])
    return .result()
  }
}

struct MagicSnapIntent: AppIntent {
  static let title: LocalizedStringResource = "Magic Snap"
  static let description = IntentDescription("Point your camera at a bill, label or meter.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "open", params: ["route": "snap"])
    return .result()
  }
}
