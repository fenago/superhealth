internal import ExpoModulesCore
import HealthKit

/// Hearing test results (audiograms) from Apple Health: the AirPods hearing test, or one typed in.
/// The HealthKit library the app uses can ask permission for audiograms but can't read them, so this
/// small module does only that: for each test, the date, where it came from, and the hearing level
/// (dB HL) per ear at each frequency. Read access is asked for in the app's normal Apple Health prompt.
final class HealthAudiogram: Module {
  private let store = HKHealthStore()

  public func definition() -> ModuleDefinition {
    AsyncFunction("read") { (sinceMs: Double, promise: Promise) in
      guard HKHealthStore.isHealthDataAvailable() else {
        promise.resolve([[String: Any]]())
        return
      }
      let start = Date(timeIntervalSince1970: sinceMs / 1000)
      let predicate = HKQuery.predicateForSamples(withStart: start, end: Date(), options: [])
      let sort = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)
      let query = HKSampleQuery(sampleType: HKObjectType.audiogramSampleType(), predicate: predicate, limit: 50, sortDescriptors: [sort]) { _, samples, _ in
        var out: [[String: Any]] = []
        for case let sample as HKAudiogramSample in samples ?? [] {
          var points: [[String: Any]] = []
          for p in sample.sensitivityPoints {
            var d: [String: Any] = ["hz": p.frequency.doubleValue(for: HKUnit.hertz())]
            if let l = p.leftEarSensitivity { d["left"] = l.doubleValue(for: HKUnit.decibelHearingLevel()) }
            if let r = p.rightEarSensitivity { d["right"] = r.doubleValue(for: HKUnit.decibelHearingLevel()) }
            points.append(d)
          }
          out.append([
            "id": sample.uuid.uuidString,
            "end": sample.endDate.timeIntervalSince1970 * 1000,
            "source": sample.sourceRevision.source.name,
            "points": points,
          ])
        }
        promise.resolve(out)
      }
      self.store.execute(query)
    }
  }
}
