package expo.modules.facesensor

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.PointF
import android.graphics.RectF
import android.graphics.SurfaceTexture
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.Image
import android.media.ImageReader
import android.net.Uri
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import android.view.TextureView
import android.view.WindowManager
import androidx.exifinterface.media.ExifInterface
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceContour
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Front-camera face checks (Google ML Kit, bundled; nothing is recorded, saved or sent). Same API as the
 * iPhone module (ios/FaceSensorModule.swift):
 * - start/stop: a live camera that sends, per frame, the color of the forehead and cheeks (pulse from the
 *   face) and, with landmarks on, each pupil's size and how open each eye is (pupil light response).
 * - analyzePhoto: mouth corners, eye corners and lids of one photo (droop check), the whites of the eyes
 *   and a white paper next to the face.
 * - the view: the live camera picture while start() runs, like a mirror, so people can place their face.
 * - photoColors: the color of one spot in a photo (inner eyelid, nail bed) and of a white paper in it.
 * The math is in src/lib/face-math.ts.
 */
class FaceSensorModule : Module() {
  private var thread: HandlerThread? = null
  private var handler: Handler? = null
  private var camera: CameraDevice? = null
  private var session: CameraCaptureSession? = null
  private var reader: ImageReader? = null
  private var request: CaptureRequest.Builder? = null
  private var landmarks = false
  private var rotation = 0
  /** The camera's view across the sensor's long side, in degrees (0 when unknown): for lib/face-distance.ts. */
  private var fov = 0.0
  private var box: RectF? = null // upright pixels
  private var skin: RectF? = null // the box, steadied, for reading color
  private var roll = 0.0
  private var n = 0
  private var miss = 0
  private var seen = 0
  private var gone = 0
  private var held = false
  private val batch = ArrayList<List<Double>>()

  private val fastDetector by lazy {
    FaceDetection.getClient(FaceDetectorOptions.Builder().setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST).build())
  }
  private val contourDetector by lazy {
    FaceDetection.getClient(
      FaceDetectorOptions.Builder()
        .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
        .setContourMode(FaceDetectorOptions.CONTOUR_MODE_ALL)
        .build(),
    )
  }
  private val photoDetector by lazy {
    FaceDetection.getClient(
      FaceDetectorOptions.Builder()
        .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
        .setContourMode(FaceDetectorOptions.CONTOUR_MODE_ALL)
        .build(),
    )
  }

  override fun definition() = ModuleDefinition {
    Name("FaceSensor")
    Events("onFrames")

    Function("start") { position: String, withLandmarks: Boolean ->
      startCamera(position != "back", withLandmarks)
    }

    Function("stop") { ->
      stopCamera()
    }

    // This build can show the live picture (older builds can't).
    Function("hasPreview") { -> true }

    Function("fieldOfView") { -> fov }

    View(FacePreviewView::class) {}

    Function("torch") { on: Boolean ->
      val req = request ?: return@Function
      req.set(CaptureRequest.FLASH_MODE, if (on) CaptureRequest.FLASH_MODE_TORCH else CaptureRequest.FLASH_MODE_OFF)
      try { session?.setRepeatingRequest(req.build(), null, handler) } catch (e: Exception) {}
    }

    AsyncFunction("setBrightness") { level: Double ->
      val act = appContext.currentActivity ?: return@AsyncFunction -1.0
      val lp = act.window.attributes
      val before = lp.screenBrightness.toDouble()
      // Below 0 hands brightness back to the phone's own setting.
      lp.screenBrightness = if (level < 0) WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE else level.toFloat().coerceIn(0f, 1f)
      act.window.attributes = lp
      before
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("analyzePhoto") { uri: String ->
      analyze(uri)
    }

    AsyncFunction("photoColors") { uri: String, x: Double, y: Double, radius: Double ->
      colors(uri, x, y, radius)
    }

    OnDestroy {
      FacePreviewView.onChange = null
      stopCamera()
    }
  }

  // ---------------------------------------------------------------- live camera

  private fun startCamera(front: Boolean, withLandmarks: Boolean): Boolean {
    stopCamera()
    val ctx = appContext.reactContext ?: return false
    val mgr = ctx.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    val facing = if (front) CameraCharacteristics.LENS_FACING_FRONT else CameraCharacteristics.LENS_FACING_BACK
    val id = mgr.cameraIdList.firstOrNull { mgr.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == facing } ?: return false
    // The phone is held upright: the picture is turned by the sensor's own angle.
    rotation = mgr.getCameraCharacteristics(id).get(CameraCharacteristics.SENSOR_ORIENTATION) ?: (if (front) 270 else 90)
    fov = try {
      val ch = mgr.getCameraCharacteristics(id)
      val size = ch.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)
      val focal = ch.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull()
      if (size != null && focal != null && focal > 0f) Math.toDegrees(2.0 * Math.atan(maxOf(size.width, size.height) / (2.0 * focal))) else 0.0
    } catch (e: Exception) {
      0.0
    }
    landmarks = withLandmarks
    // The picture's surface can arrive after the camera has started, or go away: join it, or leave it out.
    FacePreviewView.onChange = { handler?.post { camera?.let { openSession(it) } } }
    box = null
    skin = null
    n = 0
    miss = 0
    seen = 0
    gone = 0
    held = false
    val t = HandlerThread("superhealth-face")
    t.start()
    thread = t
    val h = Handler(t.looper)
    handler = h
    val r = if (withLandmarks) ImageReader.newInstance(1280, 720, ImageFormat.YUV_420_888, 3) else ImageReader.newInstance(640, 480, ImageFormat.YUV_420_888, 3)
    reader = r
    r.setOnImageAvailableListener({ rd ->
      val img = rd.acquireLatestImage() ?: return@setOnImageAvailableListener
      try {
        frame(img)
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
          openSession(cam)
        }

        override fun onDisconnected(cam: CameraDevice) {
          cam.close()
        }

        override fun onError(cam: CameraDevice, error: Int) {
          cam.close()
        }
      }, h)
    } catch (e: Exception) {
      stopCamera()
      return false
    }
    return true
  }

  /** Frames for the math, plus the picture on screen when there is one. Runs on the camera's thread. */
  private fun openSession(cam: CameraDevice, withPicture: Boolean = true) {
    val r = reader ?: return
    val h = handler ?: return
    val picture = if (withPicture) FacePreviewView.surface?.takeIf { it.isValid } else null
    try {
      @Suppress("DEPRECATION")
      cam.createCaptureSession(listOfNotNull(r.surface, picture), object : CameraCaptureSession.StateCallback() {
        override fun onConfigured(s: CameraCaptureSession) {
          if (camera !== cam) return
          session = s
          try {
            val req = cam.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW)
            req.addTarget(r.surface)
            if (picture != null) req.addTarget(picture)
            req.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
            request = req
            if (held) {
              req.set(CaptureRequest.CONTROL_AE_LOCK, true)
              req.set(CaptureRequest.CONTROL_AWB_LOCK, true)
            }
            s.setRepeatingRequest(req.build(), null, h)
            // Pupils: once settled, hold exposure and color still, or their automatic changes would hide the
            // pupil's response to the light. Pulse: held once a face is in view (see frame).
            if (landmarks) h.postDelayed({ holdExposure(true) }, 1500)
          } catch (e: Exception) {
            // Camera closed while starting, or the picture went away: the check still works without it.
            if (picture != null && camera === cam) openSession(cam, false)
          }
        }

        override fun onConfigureFailed(s: CameraCaptureSession) {
          if (picture != null && camera === cam) openSession(cam, false)
        }
      }, h)
    } catch (e: Exception) {
      if (picture != null) openSession(cam, false) else cam.close()
    }
  }

  /** Hold brightness and color still (their automatic changes would look like a pulse), or let them adjust again. */
  private fun holdExposure(hold: Boolean) {
    try {
      val req = request ?: return
      req.set(CaptureRequest.CONTROL_AE_LOCK, hold)
      req.set(CaptureRequest.CONTROL_AWB_LOCK, hold)
      session?.setRepeatingRequest(req.build(), null, handler)
    } catch (e: Exception) {}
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
    thread = null
    handler = null
    batch.clear()
  }

  /** A YUV camera frame read in upright coordinates (the way ML Kit returns them). */
  private class Yuv(img: Image, private val rot: Int) {
    private val w = img.width
    private val h = img.height
    private val yp = img.planes[0]
    private val up = img.planes[1]
    private val vp = img.planes[2]
    val upW = if (rot % 180 == 0) w else h
    val upH = if (rot % 180 == 0) h else w

    private fun rawX(ux: Int, uy: Int) = when (rot) { 90 -> uy; 180 -> w - 1 - ux; 270 -> w - 1 - uy; else -> ux }
    private fun rawY(ux: Int, uy: Int) = when (rot) { 90 -> h - 1 - ux; 180 -> h - 1 - uy; 270 -> ux; else -> uy }
    private fun at(p: Image.Plane, x: Int, y: Int): Int {
      val i = y * p.rowStride + x * p.pixelStride
      return if (i < p.buffer.limit()) p.buffer.get(i).toInt() and 0xFF else 0
    }

    fun luma(ux: Int, uy: Int): Double = at(yp, rawX(ux, uy), rawY(ux, uy)).toDouble()

    fun rgb(ux: Int, uy: Int): DoubleArray {
      val x = rawX(ux, uy)
      val y = rawY(ux, uy)
      val yy = at(yp, x, y).toDouble()
      val u = at(up, x / 2, y / 2) - 128.0
      val v = at(vp, x / 2, y / 2) - 128.0
      return doubleArrayOf(yy + 1.402 * v, yy - 0.344 * u - 0.714 * v, yy + 1.772 * u)
    }

    fun mean(rects: List<RectF>, step: Int = 2): DoubleArray? {
      var r = 0.0
      var g = 0.0
      var b = 0.0
      var k = 0
      for (rc in rects) {
        var y = max(0, rc.top.toInt())
        while (y <= min(upH - 1, rc.bottom.toInt())) {
          var x = max(0, rc.left.toInt())
          while (x <= min(upW - 1, rc.right.toInt())) {
            val c = rgb(x, y)
            r += c[0]; g += c[1]; b += c[2]; k++
            x += step
          }
          y += step
        }
      }
      return if (k > 0) doubleArrayOf(r / k, g / k, b / k) else null
    }
  }

  private fun frame(img: Image) {
    val t = img.timestamp / 1e9
    val yuv = Yuv(img, rotation)
    n++
    var face: Face? = null
    // The face box every third frame is enough for the pulse; pupils need contours every frame.
    if (landmarks || box == null || n % 3 == 0) {
      val faces = Tasks.await((if (landmarks) contourDetector else fastDetector).process(InputImage.fromMediaImage(img, rotation)))
      face = faces.maxByOrNull { it.boundingBox.width() * it.boundingBox.height() }
      if (face != null) {
        val now = RectF(face.boundingBox)
        box = now
        miss = 0
        roll = face.headEulerAngleZ.toDouble()
        // The box jitters from frame to frame; reading slightly different skin each time hides the pulse.
        val k = skin
        skin = if (k != null && Math.abs(k.centerX() - now.centerX()) < k.width() * 0.25f && Math.abs(k.width() - now.width()) < k.width() * 0.3f) {
          val m = { a: Float, b: Float -> a + (b - a) * 0.15f }
          RectF(m(k.left, now.left), m(k.top, now.top), m(k.right, now.right), m(k.bottom, now.bottom))
        } else now
      } else if (++miss > 3) {
        box = null
        skin = null
      }
    }
    // Pulse: hold the brightness once the face has been in view for about a second; start over if it's gone for 2.
    if (!landmarks) {
      if (box != null) { seen++; gone = 0 } else { gone++; if (!held || gone > 60) seen = 0 }
      if (!held && seen >= 30) { held = true; holdExposure(true) }
      if (held && gone > 60) { held = false; holdExposure(false) }
    }
    val row = arrayListOf(t, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, -1.0, -1.0, -1.0, -1.0)
    val b = box
    if (b != null) {
      val k = skin ?: b
      val rr = { x0: Float, y0: Float, x1: Float, y1: Float -> RectF(k.left + x0 * k.width(), k.top + y0 * k.height(), k.left + x1 * k.width(), k.top + y1 * k.height()) }
      // Forehead and both cheeks: skin with the most blood flow and the least movement.
      val c = yuv.mean(listOf(rr(0.3f, 0.05f, 0.7f, 0.18f), rr(0.15f, 0.5f, 0.38f, 0.68f), rr(0.62f, 0.5f, 0.85f, 0.68f)))
      if (c != null) {
        row[1] = 1.0; row[2] = c[0]; row[3] = c[1]; row[4] = c[2]
      }
      row[5] = (b.left / yuv.upW).toDouble(); row[6] = (b.top / yuv.upH).toDouble()
      row[7] = (b.width() / yuv.upW).toDouble(); row[8] = (b.height() / yuv.upH).toDouble()
      if (landmarks && face != null) {
        val eyes = listOfNotNull(face.getContour(FaceContour.LEFT_EYE)?.points, face.getContour(FaceContour.RIGHT_EYE)?.points)
          .filter { it.size >= 4 }
          .sortedBy { pts -> pts.map { it.x }.average() }
        if (eyes.size == 2) {
          val a = pupil(yuv, eyes[0])
          val bb = pupil(yuv, eyes[1])
          row[9] = a.first; row[10] = bb.first; row[11] = a.second; row[12] = bb.second
        }
      }
    }
    // Then: picture width and height, head tilt (degrees), and 1 when the brightness is held.
    row.addAll(listOf(yuv.upW.toDouble(), yuv.upH.toDouble(), roll, if (held) 1.0 else 0.0))
    batch.add(row)
    if (batch.size >= 6) {
      sendEvent("onFrames", mapOf("frames" to ArrayList(batch)))
      batch.clear()
    }
  }

  /** Pupil size as a share of the eye's width (the darkest round spot in the middle of the eye), and lid opening. */
  private fun pupil(yuv: Yuv, eye: List<PointF>): Pair<Double, Double> {
    val minX = eye.minOf { it.x }.toDouble()
    val maxX = eye.maxOf { it.x }.toDouble()
    val minY = eye.minOf { it.y }.toDouble()
    val maxY = eye.maxOf { it.y }.toDouble()
    val ew = maxX - minX
    if (ew <= 6) return Pair(-1.0, -1.0)
    val open = (maxY - minY) / ew
    val cx = (minX + maxX) / 2
    val cy = (minY + maxY) / 2
    val half = ew * 0.28
    val x0 = max(0, (cx - half).toInt())
    val x1 = min(yuv.upW - 1, (cx + half).toInt())
    val y0 = max(0, max(minY, cy - half).toInt())
    val y1 = min(yuv.upH - 1, min(maxY, cy + half).toInt())
    if (x1 <= x0 + 2 || y1 <= y0 + 2) return Pair(-1.0, open)
    val lum = ArrayList<Double>((x1 - x0 + 1) * (y1 - y0 + 1))
    for (y in y0..y1) for (x in x0..x1) lum.add(yuv.luma(x, y))
    lum.sort()
    val lo = lum[(lum.size * 0.02).toInt()]
    val med = lum[lum.size / 2]
    if (med - lo < 8) return Pair(-1.0, open)
    val thr = lo + 0.35 * (med - lo)
    val k = lum.count { it < thr }
    return Pair(2 * sqrt(k / PI) / ew, open)
  }

  // ---------------------------------------------------------------- photos

  private class Px(val bmp: Bitmap) {
    val w = bmp.width
    val h = bmp.height
    private val px = IntArray(w * h).also { bmp.getPixels(it, 0, w, 0, 0, w, h) }
    fun rgb(x: Int, y: Int): DoubleArray {
      val p = px[y * w + x]
      return doubleArrayOf(Color.red(p).toDouble(), Color.green(p).toDouble(), Color.blue(p).toDouble())
    }
  }

  /** The photo turned upright (EXIF) and made at most 1280 pixels on its long side. */
  private fun load(uri: String): Bitmap {
    val ctx = appContext.reactContext ?: throw FaceException("unreadable")
    val u = Uri.parse(if (uri.startsWith("/")) "file://$uri" else uri)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    ctx.contentResolver.openInputStream(u)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    var sample = 1
    while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 1280) sample *= 2
    val raw = ctx.contentResolver.openInputStream(u)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
      ?: throw FaceException("unreadable")
    val deg = ctx.contentResolver.openInputStream(u)?.use { ExifInterface(it).rotationDegrees } ?: 0
    val m = Matrix()
    if (deg != 0) m.postRotate(deg.toFloat())
    val s = min(1f, 1280f / max(raw.width, raw.height))
    if (s < 1f) m.postScale(s, s)
    return if (deg == 0 && s >= 1f) raw else Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, m, true)
  }

  private fun inside(x: Float, y: Float, poly: List<PointF>): Boolean {
    var c = false
    var j = poly.size - 1
    for (i in poly.indices) {
      val a = poly[i]
      val b = poly[j]
      if ((a.y > y) != (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c
      j = i
    }
    return c
  }

  /** The whites of the eyes: the brightest quarter of each eye's pixels, skipping shiny glints. */
  private fun sclera(p: Px, eyes: List<List<PointF>>): List<Double>? {
    val px = ArrayList<DoubleArray>()
    for (poly in eyes) {
      val x0 = max(0, poly.minOf { it.x }.toInt())
      val x1 = min(p.w - 1, poly.maxOf { it.x }.toInt())
      val y0 = max(0, poly.minOf { it.y }.toInt())
      val y1 = min(p.h - 1, poly.maxOf { it.y }.toInt())
      for (y in y0..y1) for (x in x0..x1) {
        if (inside(x + 0.5f, y + 0.5f, poly)) {
          val c = p.rgb(x, y)
          px.add(doubleArrayOf(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2], c[0], c[1], c[2]))
        }
      }
    }
    if (px.size < 20) return null
    px.sortByDescending { it[0] }
    val pick = px.subList((px.size * 0.03).toInt(), max((px.size * 0.03).toInt() + 1, (px.size * 0.28).toInt()))
    return listOf(pick.sumOf { it[1] } / pick.size, pick.sumOf { it[2] } / pick.size, pick.sumOf { it[3] } / pick.size)
  }

  /** A white paper outside `skip`: bright, close to gray, not blown out. The brightest fifth of those. */
  private fun white(p: Px, skip: RectF): List<Double>? {
    val px = ArrayList<DoubleArray>()
    var y = 0
    while (y < p.h) {
      var x = 0
      while (x < p.w) {
        if (!skip.contains(x.toFloat(), y.toFloat())) {
          val c = p.rgb(x, y)
          val hi = maxOf(c[0], c[1], c[2])
          val lo = minOf(c[0], c[1], c[2])
          if (lo >= 100 && hi <= 250 && (hi - lo) / hi <= 0.38) px.add(doubleArrayOf(c[0] + c[1] + c[2], c[0], c[1], c[2]))
        }
        x += 2
      }
      y += 2
    }
    if (px.size < 150) return null
    px.sortByDescending { it[0] }
    val pick = px.subList(0, max(1, px.size / 5))
    return listOf(pick.sumOf { it[1] } / pick.size, pick.sumOf { it[2] } / pick.size, pick.sumOf { it[3] } / pick.size)
  }

  private fun pair(p: PointF) = listOf(p.x.toDouble(), p.y.toDouble())

  private fun eyeMarks(pts: List<PointF>, imageLeft: Boolean): Map<String, List<Double>> {
    val minX = pts.minByOrNull { it.x }!!
    val maxX = pts.maxByOrNull { it.x }!!
    return mapOf(
      "inner" to pair(if (imageLeft) maxX else minX),
      "outer" to pair(if (imageLeft) minX else maxX),
      "top" to pair(pts.minByOrNull { it.y }!!),
      "bottom" to pair(pts.maxByOrNull { it.y }!!),
    )
  }

  private fun analyze(uri: String): Map<String, Any>? {
    val bmp = load(uri)
    val faces = Tasks.await(photoDetector.process(InputImage.fromBitmap(bmp, 0)))
    val face = faces.maxByOrNull { it.boundingBox.width() * it.boundingBox.height() } ?: return null
    val eyes = listOfNotNull(face.getContour(FaceContour.LEFT_EYE)?.points, face.getContour(FaceContour.RIGHT_EYE)?.points)
      .filter { it.size >= 4 }
      .sortedBy { pts -> pts.map { it.x }.average() }
    val lips = (face.getContour(FaceContour.UPPER_LIP_TOP)?.points ?: emptyList()) + (face.getContour(FaceContour.LOWER_LIP_BOTTOM)?.points ?: emptyList())
    if (eyes.size != 2 || lips.size < 2) return null
    val fb = RectF(face.boundingBox)
    val p = Px(bmp)
    val out = mutableMapOf<String, Any>(
      "width" to bmp.width,
      "height" to bmp.height,
      "face" to listOf(fb.left.toDouble(), fb.top.toDouble(), fb.width().toDouble(), fb.height().toDouble()),
      "yaw" to face.headEulerAngleY.toDouble(),
      "roll" to face.headEulerAngleZ.toDouble(),
      "mouthA" to pair(lips.minByOrNull { it.x }!!),
      "mouthB" to pair(lips.maxByOrNull { it.x }!!),
      "eyeA" to eyeMarks(eyes[0], true),
      "eyeB" to eyeMarks(eyes[1], false),
    )
    sclera(p, eyes)?.let { out["sclera"] = it }
    // Hair and forehead lights can look white: skip the face and a margin around it.
    white(p, RectF(fb.left - fb.width() * 0.15f, fb.top - fb.height() * 0.25f, fb.right + fb.width() * 0.15f, fb.bottom + fb.height() * 0.25f))?.let { out["white"] = it }
    return out
  }

  private fun colors(uri: String, x: Double, y: Double, radius: Double): Map<String, Any>? {
    val p = Px(load(uri))
    val cx = x * p.w
    val cy = y * p.h
    val r = max(3.0, radius * min(p.w, p.h))
    var sr = 0.0
    var sg = 0.0
    var sb = 0.0
    var k = 0
    for (yy in max(0, (cy - r).toInt())..min(p.h - 1, (cy + r).toInt())) {
      for (xx in max(0, (cx - r).toInt())..min(p.w - 1, (cx + r).toInt())) {
        if ((xx - cx) * (xx - cx) + (yy - cy) * (yy - cy) <= r * r) {
          val c = p.rgb(xx, yy)
          sr += c[0]; sg += c[1]; sb += c[2]; k++
        }
      }
    }
    if (k == 0) return null
    val out = mutableMapOf<String, Any>("width" to p.w, "height" to p.h, "target" to listOf(sr / k, sg / k, sb / k))
    white(p, RectF((cx - r * 1.5).toFloat(), (cy - r * 1.5).toFloat(), (cx + r * 1.5).toFloat(), (cy + r * 1.5).toFloat()))?.let { out["white"] = it }
    return out
  }
}

class FaceException(code: String) : CodedException(code)

/** The running camera's picture (Android mirrors the front camera by itself). Give it the camera's 3:4 shape. */
class FacePreviewView(context: Context, appContext: AppContext) : ExpoView(context, appContext), TextureView.SurfaceTextureListener {
  companion object {
    @Volatile var surface: Surface? = null
    @Volatile var onChange: (() -> Unit)? = null
  }

  override val shouldUseAndroidLayout = true
  private var mine: Surface? = null

  init {
    val tv = TextureView(context)
    tv.surfaceTextureListener = this
    addView(tv, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  override fun onSurfaceTextureAvailable(st: SurfaceTexture, width: Int, height: Int) {
    st.setDefaultBufferSize(640, 480)
    mine = Surface(st)
    surface = mine
    onChange?.invoke()
  }

  override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, width: Int, height: Int) {}

  override fun onSurfaceTextureUpdated(st: SurfaceTexture) {}

  override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
    if (surface === mine) {
      surface = null
      onChange?.invoke()
    }
    mine?.release()
    mine = null
    return true
  }
}
