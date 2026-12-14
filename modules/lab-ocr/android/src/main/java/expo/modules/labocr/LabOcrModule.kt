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
 * recognizePdf draws each PDF page as a picture (PdfRenderer) and reads it; recognizeImage reads a photo.
 * Each result is a line of text with its box on the page (0–1, origin at the top left).
 */
class LabOcrModule : Module() {
  private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

  override fun definition() = ModuleDefinition {
    Name("LabOcr")

    AsyncFunction("recognizePdf") { uri: String, maxPages: Int ->
      val ctx = appContext.reactContext ?: throw OcrException("unreadable")
      val fd = try {
        ctx.contentResolver.openFileDescriptor(Uri.parse(if (uri.startsWith("/")) "file://$uri" else uri), "r")
      } catch (e: Exception) {
        null
      } ?: throw OcrException("unreadable")
      val pages = mutableListOf<List<Map<String, Any>>>()
      fd.use {
        val renderer = try {
          PdfRenderer(it)
        } catch (e: SecurityException) {
          throw OcrException("encrypted")
        } catch (e: Exception) {
          throw OcrException("unreadable")
        }
        renderer.use { r ->
          for (i in 0 until minOf(r.pageCount, maxOf(1, maxPages))) {
            r.openPage(i).use { page ->
              // About 2,200 pixels wide (about 260 dpi for a letter page): sharp enough for small print, light enough for older phones.
              val scale = (2200f / maxOf(page.width, 1)).coerceIn(1f, 4f)
              val bmp = Bitmap.createBitmap((page.width * scale).toInt(), (page.height * scale).toInt(), Bitmap.Config.ARGB_8888)
              bmp.eraseColor(Color.WHITE)
              page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
              pages.add(read(InputImage.fromBitmap(bmp, 0), bmp.width, bmp.height))
              bmp.recycle()
            }
          }
        }
      }
      pages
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
