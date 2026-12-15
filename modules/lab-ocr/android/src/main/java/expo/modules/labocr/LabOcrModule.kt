package expo.modules.labocr

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * On-phone text recognition for scanned lab reports (Google ML Kit, bundled; nothing leaves the phone).
 * recognizePdf draws each PDF page as a picture (PdfRenderer) and reads it; recognizePdfPages does the same
 * for a range of pages (long files are read a few pages at a time); recognizeImage reads a photo.
 * Each result is a line of text with its box on the page (0–1, origin at the top left).
 */
class LabOcrModule : Module() {
  private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

  override fun definition() = ModuleDefinition {
    Name("LabOcr")

    AsyncFunction("recognizePdf") { uri: String, maxPages: Int ->
      withPdf(uri) { r -> (0 until minOf(r.pageCount, maxOf(1, maxPages))).map { readPage(r, it) } }
    }

    // How many pages a PDF has (for reading a long one in ranges).
    AsyncFunction("pdfPageCount") { uri: String ->
      withPdf(uri) { r -> r.pageCount }
    }

    // Pages from until to (0-based, `to` exclusive, clamped to the page count), one result per page in order.
    AsyncFunction("recognizePdfPages") { uri: String, from: Int, to: Int ->
      withPdf(uri) { r -> (maxOf(0, from) until minOf(r.pageCount, to)).map { readPage(r, it) } }
    }

    AsyncFunction("recognizeImage") { uri: String ->
      val ctx = appContext.reactContext ?: throw OcrException("unreadable")
      val img = try {
        InputImage.fromFilePath(ctx, Uri.parse(if (uri.startsWith("/")) "file://$uri" else uri))
      } catch (e: Exception) {
        throw OcrException("unreadable")
      }
      // fromFilePath turns the photo upright; the boxes are in the upright picture.
      val upright = img.rotationDegrees % 180 == 0
      read(img, if (upright) img.width else img.height, if (upright) img.height else img.width)
    }
  }

  /** Open a PDF for drawing its pages, run [block], and close it (the file and the renderer). */
  private fun <T> withPdf(uri: String, block: (PdfRenderer) -> T): T {
    val ctx = appContext.reactContext ?: throw OcrException("unreadable")
    val fd = try {
      ctx.contentResolver.openFileDescriptor(Uri.parse(if (uri.startsWith("/")) "file://$uri" else uri), "r")
    } catch (e: Exception) {
      null
    } ?: throw OcrException("unreadable")
    return fd.use {
      val renderer = try {
        PdfRenderer(it)
      } catch (e: SecurityException) {
        throw OcrException("encrypted")
      } catch (e: Exception) {
        throw OcrException("unreadable")
      }
      renderer.use(block)
    }
  }

  /**
   * Draw one page as a picture and read it. The page and its bitmap are closed and recycled before the
   * next page, so a 500-page file doesn't keep growing in memory.
   */
  private fun readPage(r: PdfRenderer, i: Int): List<Map<String, Any>> =
    r.openPage(i).use { page ->
      // About 2,200 pixels wide (about 260 dpi for a letter page): sharp enough for small print, light enough for older phones.
      val scale = (2200f / maxOf(page.width, 1)).coerceIn(1f, 4f)
      val bmp = Bitmap.createBitmap((page.width * scale).toInt(), (page.height * scale).toInt(), Bitmap.Config.ARGB_8888)
      try {
        bmp.eraseColor(Color.WHITE)
        page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
        readBanded(bmp)
      } finally {
        bmp.recycle()
      }
    }

  /**
   * Reading a whole page can drop a short number standing alone in a column ("190"). So the page is
   * read whole and again in overlapping bands (each a fifth of the page), and the pieces are merged:
   * a piece mostly covering one already kept is the same text read twice.
   */
  private fun readBanded(bmp: Bitmap): List<Map<String, Any>> {
    data class Item(val text: String, val x: Double, val y: Double, val w: Double, val h: Double)
    fun items(list: List<Map<String, Any>>) = list.map { Item(it["text"] as String, it["x"] as Double, it["y"] as Double, it["w"] as Double, it["h"] as Double) }
    val all = items(read(InputImage.fromBitmap(bmp, 0), bmp.width, bmp.height)).toMutableList()
    val bh = 0.2
    val step = 0.13
    var top = 0.0
    while (top < 1) {
      val h = minOf(bh, 1 - top)
      val y0 = (top * bmp.height).toInt()
      val ph = minOf((h * bmp.height).toInt(), bmp.height - y0)
      if (ph > 8) {
        val band = Bitmap.createBitmap(bmp, 0, y0, bmp.width, ph)
        try {
          for (it in items(read(InputImage.fromBitmap(band, 0), band.width, band.height))) {
            // A piece cut by the band's edge: the next band has it whole.
            if (it.y < 0.02 && top > 0) continue
            if (it.y + it.h > 0.98 && top + h < 1) continue
            all.add(Item(it.text, it.x, top + it.y * h, it.w, it.h * h))
          }
        } finally {
          // createBitmap can hand back the page bitmap itself (a band covering all of it): never recycle that here.
          if (band !== bmp) band.recycle()
        }
      }
      top += step
    }
    val kept = mutableListOf<Item>()
    for (it in all.sortedByDescending { it.text.length }) {
      val dup = kept.any { k ->
        val ix = maxOf(0.0, minOf(it.x + it.w, k.x + k.w) - maxOf(it.x, k.x))
        val iy = maxOf(0.0, minOf(it.y + it.h, k.y + k.h) - maxOf(it.y, k.y))
        ix * iy > 0.5 * minOf(it.w * it.h, k.w * k.h)
      }
      if (!dup) kept.add(it)
    }
    return kept.map { mapOf("text" to it.text, "x" to it.x, "y" to it.y, "w" to it.w, "h" to it.h) }
  }

  private fun read(img: InputImage, w: Int, h: Int): List<Map<String, Any>> {
    val text: Text = Tasks.await(recognizer.process(img))
    val out = mutableListOf<Map<String, Any>>()
    for (block in text.textBlocks) for (line in block.lines) {
      val b = line.boundingBox ?: continue
      out.add(
        mapOf(
          "text" to line.text,
          "x" to b.left.toDouble() / w,
          "y" to b.top.toDouble() / h,
          "w" to b.width().toDouble() / w,
          "h" to b.height().toDouble() / h,
        ),
      )
    }
    return out
  }
}

class OcrException(code: String) : CodedException(code)
