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
import android.os.SystemClock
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
        x += 4
      }
      y += 4
    }
    return if (n > 0) sum.toDouble() / n else 0.0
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
    val r = ImageReader.newInstance(320, 240, ImageFormat.YUV_420_888, 3)
    reader = r
    r.setOnImageAvailableListener({ rd ->
      val img = rd.acquireLatestImage() ?: return@setOnImageAvailableListener
      try {
        val yy = avgPlane(img.planes[0], img.width, img.height)
        val u = avgPlane(img.planes[1], img.width / 2, img.height / 2)
        val v = avgPlane(img.planes[2], img.width / 2, img.height / 2)
        val red = yy + 1.402 * (v - 128)
        val green = yy - 0.344 * (u - 128) - 0.714 * (v - 128)
        val blue = yy + 1.772 * (u - 128)
        batch.add(listOf(SystemClock.elapsedRealtimeNanos() / 1e9, red, green, blue))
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
    thread = null
    batch.clear()
  }
}
