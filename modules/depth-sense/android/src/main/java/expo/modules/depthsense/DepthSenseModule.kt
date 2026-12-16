package expo.modules.depthsense

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Depth-sensor body checks on Android. ARCore Depth is not wired up yet, so this reports that no depth camera,
 * body tracking or camera-motion stream is available and the screens use their phone-only ways instead
 * (a coin for scale, a tape measure, counting breaths by tapping, the phone's motion sensors along the limb).
 */
class DepthSenseModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DepthSense")

    Function("capabilities") {
      mapOf("platform" to "android", "ar" to false, "depth" to false, "body" to false, "motion" to false)
    }
  }
}
