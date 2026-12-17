package nativemods

import android.content.Context
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Fingertip pulse: the back camera with the flashlight on reads tiny changes in how red the fingertip
 * looks as blood pulses through it. Sends the average color of each frame to JavaScript in batches.
 */
class PulseSensor : Module() {
  private var thread: HandlerThread? = null
  private var camera: CameraDevice? = null
  private var session: CameraCaptureSession? = null
  private var reader: ImageReader? = null
  private val batch = ArrayList<List<Double>>()
  private var request: CaptureRequest.Builder? = null
  private var handler: Handler? = null
  // Brightness for a lit fingertip: brought down until red is inside its range, then held still, or the camera's
  // own corrections cancel the pulse (the same idea as PulseSensor.swift).
  private var darkest = 0
  private var brightest = 0
  private var dark = 0
  private var comp = 0
  private var held = false
  private var setting = 0
  private var wait = 15
  private var good = 0
  private var off = 0

  override fun definition() = ModuleDefinition {
    Events("onSamples")

    Function("start") { ->
      startCamera()
    }

    Function("stop") { ->
      stopCamera()
    }

    OnDestroy {
      stopCamera()
    }
  }

  private fun apply(hold: Boolean) {
    val req = request ?: return
    try {
      req.set(CaptureRequest.CONTROL_AE_EXPOSURE_COMPENSATION, comp)
      req.set(CaptureRequest.CONTROL_AE_LOCK, hold)
      session?.setRepeatingRequest(req.build(), null, handler)
    } catch (e: Exception) {}
    held = hold
    good = 0
  }

  private fun tune(r: Double, g: Double, b: Double) {
    if (wait > 0) { wait--; return }
    // The same loose rule as fingerOn in lib/pulse.ts: a finger is often a tan glow, not deep red.
    val finger = r > 25 && r > g * 1.05 && r > b * 1.2
    if (!finger) {
      // Nearly black: most likely a finger pressed over the lens. Make the picture brighter (as in PulseSensor.swift).
      if (r + g + b < 60) {
        if (++dark > 10 && (held || comp < brightest)) {
          comp = minOf(brightest, comp + maxOf(1, brightest / 2))
          setting++
          wait = 10
          apply(false)
        }
        return
      }
      dark = 0
      // No finger for a second: back to automatic, so the next one is seen.
      if (++off > 30 && (held || comp != 0)) { comp = 0; setting++; wait = 15; apply(false) }
      return
    }
    off = 0
    dark = 0
    if (held) return
    if (r > 225 && comp > darkest) {
      comp = maxOf(darkest, comp - maxOf(1, -darkest / 4))
      setting++
      wait = 10
      apply(false)
    } else if (++good >= 5) apply(true)
  }

  /** Every second dot: the more that are averaged, the less grain, and a weak heartbeat is smaller than grain. */
  private fun avgPlane(plane: Image.Plane, w: Int, h: Int): Double {
    val buf = plane.buffer
    val rs = plane.rowStride
    val ps = plane.pixelStride
    var sum = 0L
    var n = 0
    var y = h / 4
    while (y < h * 3 / 4) {
      var x = w / 4
      while (x < w * 3 / 4) {
        val i = y * rs + x * ps
        if (i < buf.limit()) {
          sum += (buf.get(i).toInt() and 0xFF)
          n++
        }
        x += 2
      }
      y += 2
    }
    return if (n > 0) sum.toDouble() / n else 0.0
  }

  /** How uneven the light is over the middle of the picture: a covered lens is one smooth glow near 0, a room is not. */
  private fun unevenness(plane: Image.Plane, w: Int, h: Int): Double {
    val buf = plane.buffer
    val sum = DoubleArray(16)
    val n = IntArray(16)
    for (y in h / 4 until h * 3 / 4 step 4) for (x in w / 4 until w * 3 / 4 step 4) {
      val i = y * plane.rowStride + x * plane.pixelStride
      if (i >= buf.limit()) continue
      val c = minOf(3, (y - h / 4) * 8 / h) * 4 + minOf(3, (x - w / 4) * 8 / w)
      sum[c] += (buf.get(i).toInt() and 0xFF).toDouble()
      n[c]++
    }
    val cells = sum.indices.map { sum[it] / maxOf(1, n[it]) }
    return (cells.maxOf { it } - cells.minOf { it }) / maxOf(1.0, cells.average())
  }

  private fun startCamera(): Boolean {
    stopCamera()
    val ctx = appContext.reactContext ?: return false
    val mgr = ctx.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    val id = mgr.cameraIdList.firstOrNull {
      mgr.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
    } ?: return false
    val t = HandlerThread("superhealth-pulse")
    t.start()
    thread = t
    val h = Handler(t.looper)
    handler = h
    val range = mgr.getCameraCharacteristics(id).get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE)
    darkest = range?.lower ?: 0
    brightest = range?.upper ?: 0
    dark = 0
    comp = 0
    held = false
    setting = 0
    wait = 15
    good = 0
    off = 0
    val r = ImageReader.newInstance(320, 240, ImageFormat.YUV_420_888, 3)
    reader = r
    r.setOnImageAvailableListener({ rd ->
      val img = rd.acquireLatestImage() ?: return@setOnImageAvailableListener
      try {
        val yy = avgPlane(img.planes[0], img.width, img.height)
        val u = avgPlane(img.planes[1], img.width / 2, img.height / 2)
        val v = avgPlane(img.planes[2], img.width / 2, img.height / 2)
        val full = yy + 1.402 * (v - 128)
        val red = minOf(255.0, full)
        val green = yy - 0.344 * (u - 128) - 0.714 * (v - 128)
        val blue = yy + 1.772 * (u - 128)
        // The camera's own time for the picture: the time it arrives here jumps around.
        batch.add(listOf(img.timestamp / 1e9, red, green, blue, if (full >= 250) 1.0 else 0.0, setting.toDouble(), if (held) 1.0 else 0.0, unevenness(img.planes[0], img.width, img.height)))
        tune(red, green, blue)
        if (batch.size >= 10) {
          sendEvent("onSamples", mapOf("samples" to ArrayList(batch)))
          batch.clear()
        }
      } catch (e: Exception) {
        // Skip a bad frame.
      } finally {
        img.close()
      }
    }, h)
    try {
      mgr.openCamera(id, object : CameraDevice.StateCallback() {
        override fun onOpened(cam: CameraDevice) {
          camera = cam
          try {
            @Suppress("DEPRECATION")
            cam.createCaptureSession(listOf(r.surface), object : CameraCaptureSession.StateCallback() {
              override fun onConfigured(s: CameraCaptureSession) {
                session = s
                try {
                  val req = cam.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW)
                  req.addTarget(r.surface)
                  req.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                  req.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_TORCH)
                  // Fixed daylight white balance, so the red glow of a lit fingertip isn't "corrected" away.
                  req.set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_DAYLIGHT)
                  request = req
                  s.setRepeatingRequest(req.build(), null, h)
                } catch (e: Exception) {
                  // Camera closed while starting.
                }
              }

              override fun onConfigureFailed(s: CameraCaptureSession) {}
            }, h)
          } catch (e: Exception) {
            cam.close()
          }
        }

        override fun onDisconnected(cam: CameraDevice) {
          cam.close()
        }

        override fun onError(cam: CameraDevice, error: Int) {
          cam.close()
        }
      }, h)
    } catch (e: SecurityException) {
      stopCamera()
      return false
    } catch (e: Exception) {
      stopCamera()
      return false
    }
    return true
  }

  private fun stopCamera() {
    try { session?.close() } catch (e: Exception) {}
    try { camera?.close() } catch (e: Exception) {}
    try { reader?.close() } catch (e: Exception) {}
    thread?.quitSafely()
    session = null
    camera = null
    reader = null
    request = null
    handler = null
    thread = null
    batch.clear()
  }
}
