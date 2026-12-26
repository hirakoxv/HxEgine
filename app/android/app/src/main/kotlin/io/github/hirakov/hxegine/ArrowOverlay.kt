package io.github.hirakov.hxegine

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** One screen-space arrow candidate from the live Rust analysis. */
data class MoveArrow(val x1: Float, val y1: Float, val x2: Float, val y2: Float, val probability: Int)

/** User-selected arrow appearance from the session snapshot. */
private data class ArrowLook(
    val color: Int = Color.rgb(201, 74, 64),
    val thickness: Float = 1f,
    val opacity: Float = 0.8f,
    val style: String = "solid",
    val count: Int = 3,
)

private fun parseLook(snapshot: JSONObject): ArrowLook {
    val text = snapshot.optString("arrow_color", "#c94a40").trim()
    val color = try {
        Color.parseColor(if (text.startsWith("#")) text else "#$text")
    } catch (_: Exception) {
        Color.rgb(201, 74, 64)
    }
    val thickness = arrowThickness(snapshot.optDouble("arrow_thickness", 1.0))
    val opacity = arrowOpacity(snapshot.optDouble("arrow_opacity", 0.8))
    val style = arrowStyleOrSolid(snapshot.optString("arrow_style", "solid"))
    val count = arrowLimit(snapshot.optInt("arrow_count", 3))
    return ArrowLook(color, thickness, opacity, style, count)
}

internal fun arrowLimit(count: Int): Int = count.coerceIn(1, 3)

internal fun arrowThickness(value: Double): Float =
    if (value.isFinite()) value.toFloat().coerceIn(0.6f, 2f) else 1f

internal fun arrowOpacity(value: Double): Float =
    if (value.isFinite()) value.toFloat().coerceIn(0.2f, 1f) else 0.8f

internal fun arrowStyleOrSolid(value: String?): String =
    if (value == "dashed" || value == "outline") value else "solid"

/** Extra candidate colors chosen to stay distinct from the primary and from each other. */
private val ARROW_CANDIDATE_PALETTE = intArrayOf(
    0xFFE0A13C.toInt(),
    0xFF4A9FD8.toInt(),
    0xFF5FB878.toInt(),
    0xFFB58AD8.toInt(),
    0xFFE87A8E.toInt(),
)
private const val MIN_ARROW_COLOR_DISTANCE_SQ = 70 * 70

private fun colorDistanceSq(first: Int, second: Int): Int {
    val dr = ((first shr 16) and 0xFF) - ((second shr 16) and 0xFF)
    val dg = ((first shr 8) and 0xFF) - ((second shr 8) and 0xFF)
    val db = (first and 0xFF) - (second and 0xFF)
    return dr * dr + dg * dg + db * db
}

/**
 * Returns the color for each of the three candidate arrows. The first arrow keeps the user's
 * chosen color; later candidates use contrasting colors picked to stay apart from it.
 */
internal fun candidateArrowColors(baseColor: Int): IntArray {
    val colors = IntArray(3)
    colors[0] = (baseColor and 0x00FFFFFF) or 0xFF000000.toInt()
    var count = 1
    for (candidate in ARROW_CANDIDATE_PALETTE) {
        if (count == colors.size) break
        var distinct = true
        for (index in 0 until count) {
            if (colorDistanceSq(candidate, colors[index]) < MIN_ARROW_COLOR_DISTANCE_SQ) {
                distinct = false
                break
            }
        }
        if (distinct) colors[count++] = candidate
    }
    // The palette has more than enough spread; if a custom base sits near several entries,
    // fill the remaining slots with the farthest unused entries so 3 arrows never share a color.
    while (count < colors.size) {
        var best = -1
        var bestScore = -1
        for (candidate in ARROW_CANDIDATE_PALETTE) {
            if ((0 until count).any { colors[it] == candidate }) continue
            var closest = Int.MAX_VALUE
            for (index in 0 until count) {
                closest = min(closest, colorDistanceSq(candidate, colors[index]))
            }
            if (closest > bestScore) {
                bestScore = closest
                best = candidate
            }
        }
        if (best < 0) break
        colors[count++] = best
    }
    return colors
}

internal fun arrowLayerAlpha(opacity: Float): Int =
    (opacity.coerceIn(0.2f, 1f) * 255f).roundToInt().coerceIn(16, 250)

internal fun blendedArrowAlpha(pixelAlpha: Int, layerAlpha: Int): Int {
    if (pixelAlpha <= 0 || layerAlpha <= 0) return 0
    val layer = layerAlpha.coerceIn(1, 250)
    return ((pixelAlpha.coerceIn(0, 255) * layer + 127) / 255).coerceIn(1, layer)
}

private const val ARROW_LAYER_ALPHA = 204
private const val MAX_BITMAP_SIDE = 4096
private const val MAX_BITMAP_PIXELS = 4_000_000
private const val MAX_LAYER_PIXELS = 2_000_000

/**
 * Draws engine/Maia arrows with percentages over the board; never accepts touches.
 *
 * MediaProjection also captures this overlay. Every arrow is therefore rendered into a bitmap
 * whose sparse alpha pixels are sent to the Rust bridge before the window shows them. The bridge
 * removes the known blend from captured frames before board detection, so arrows stay visible
 * without hiding, flickering or corrupting the board.
 */
class ArrowOverlay(private val service: AccessibilityService) {
    private data class LayerKey(
        val epoch: Long,
        val board: Rect,
        val arrows: List<MoveArrow>,
        val look: ArrowLook,
    )

    private val windows = service.getSystemService(WindowManager::class.java)
    private val view = ArrowView(service)
    private val params = WindowManager.LayoutParams(
        1, 1, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
        PixelFormat.TRANSLUCENT
    ).apply { gravity = Gravity.TOP or Gravity.LEFT }
    private var attached = false
    private var closed = false
    private var published = false
    private var lastKey: LayerKey? = null

    @Volatile var showing = false
        private set

    fun update(snapshot: JSONObject) {
        if (closed) return
        if (!snapshot.optBoolean("show_arrows")) {
            hide()
            return
        }
        val look = parseLook(snapshot)
        val arrows = parseArrows(snapshot, look.count)
        if (arrows.isEmpty()) {
            hide()
            return
        }
        val epoch = PilotRuntime.captureEpoch
        val board = if (epoch == 0L) null else readBoard(epoch)
        if (epoch == 0L || board == null) {
            hide()
            return
        }
        val key = LayerKey(epoch, board, arrows, look)
        if (key == lastKey && showing) return
        val layerAlpha = arrowLayerAlpha(look.opacity)
        val bitmap = render(board, arrows, look) ?: run {
            hide()
            return
        }
        // Publish before showing so any captured frame containing these arrows is unblended.
        if (!publish(epoch, board, bitmap, layerAlpha)) {
            if (!bitmap.isRecycled) bitmap.recycle()
            hide()
            return
        }
        params.x = board.left
        params.y = board.top
        params.width = bitmap.width
        params.height = bitmap.height
        view.setLayer(bitmap, layerAlpha)
        try {
            if (attached) {
                windows.updateViewLayout(view, params)
            } else {
                windows.addView(view, params)
                attached = true
            }
            view.visibility = View.VISIBLE
            showing = true
            lastKey = key
        } catch (_: Exception) {
            hide()
        }
    }

    private fun readBoard(epoch: Long): Rect? {
        val raw = try { PlatformBridge.boardBounds(epoch) } catch (_: Exception) { null } ?: return null
        return try {
            val values = JSONArray(raw)
            if (values.length() != 4) return null
            val rect = Rect(values.getInt(0), values.getInt(1), values.getInt(2), values.getInt(3))
            if (rect.width() <= 0 || rect.height() <= 0) null else rect
        } catch (_: Exception) { null }
    }

    private fun parseArrows(snapshot: JSONObject, count: Int): List<MoveArrow> {
        val live = snapshot.optJSONObject("live") ?: return emptyList()
        val values = live.optJSONArray("arrows") ?: return emptyList()
        val limit = arrowLimit(count)
        val result = ArrayList<MoveArrow>(values.length().coerceAtMost(limit))
        for (i in 0 until values.length()) {
            val value = values.optJSONObject(i) ?: continue
            val x1 = value.optDouble("x1", Double.NaN)
            val y1 = value.optDouble("y1", Double.NaN)
            val x2 = value.optDouble("x2", Double.NaN)
            val y2 = value.optDouble("y2", Double.NaN)
            if (!x1.isFinite() || !y1.isFinite() || !x2.isFinite() || !y2.isFinite()) continue
            val probability = value.optInt("probability", 0).coerceIn(0, 100)
            result.add(MoveArrow(x1.toFloat(), y1.toFloat(), x2.toFloat(), y2.toFloat(), probability))
            if (result.size == limit) break
        }
        return result
    }

    private fun layerArea(width: Int, height: Int): Boolean =
        width > 0 && height > 0 && width <= MAX_BITMAP_SIDE && height <= MAX_BITMAP_SIDE &&
            width.toLong() * height.toLong() <= MAX_BITMAP_PIXELS

    private fun render(board: Rect, arrows: List<MoveArrow>, look: ArrowLook): Bitmap? {
        val width = board.width()
        val height = board.height()
        if (!layerArea(width, height)) return null
        val bitmap = try {
            Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        } catch (_: Exception) {
            return null
        } catch (_: OutOfMemoryError) {
            return null
        }
        return try {
            drawArrows(Canvas(bitmap), width, height, board.left, board.top, arrows,
                look, service.resources.displayMetrics.density)
            bitmap
        } catch (_: Exception) {
            bitmap.recycle()
            null
        } catch (_: OutOfMemoryError) {
            bitmap.recycle()
            null
        }
    }

    /** Sends only drawn pixels (local index + effective ARGB) to the native bridge. */
    private fun publish(epoch: Long, board: Rect, bitmap: Bitmap, layerAlpha: Int): Boolean {
        val width = bitmap.width
        val height = bitmap.height
        if (!layerArea(width, height)) return false
        val pixels = try {
            IntArray(width * height)
        } catch (_: OutOfMemoryError) {
            return false
        }
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
        var count = 0
        for (pixel in pixels) if ((pixel ushr 24) != 0) count++
        if (count == 0 || count > MAX_LAYER_PIXELS) return false
        val buffer = try {
            ByteBuffer.allocateDirect(count * 8).order(ByteOrder.LITTLE_ENDIAN)
        } catch (_: OutOfMemoryError) {
            return false
        }
        for ((index, pixel) in pixels.withIndex()) {
            val pixelAlpha = pixel ushr 24
            if (pixelAlpha == 0) continue
            // The view draws the bitmap with the chosen layer alpha so removal stays stable (< 255).
            val alpha = blendedArrowAlpha(pixelAlpha, layerAlpha)
            buffer.putInt(index)
            buffer.putInt((alpha shl 24) or (pixel and 0x00FFFFFF))
        }
        return try {
            PlatformBridge.arrowLayer(epoch, board.left, board.top, width, height, count, buffer)
            published = true
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun hide() {
        val hadLayer = published
        showing = false
        lastKey = null
        if (attached) {
            attached = false
            try { windows.removeViewImmediate(view) } catch (_: Exception) {}
        }
        view.setLayer(null)
        // Clear after the view is gone so frames still holding arrows are rejected until a
        // clean capture arrives.
        if (hadLayer) clearLayer()
    }

    private fun clearLayer() {
        published = false
        val epoch = PilotRuntime.captureEpoch
        if (epoch == 0L) return
        try {
            PlatformBridge.arrowLayer(epoch, 0, 0, 0, 0, 0, ByteBuffer.allocateDirect(0))
        } catch (_: Exception) {}
    }

    fun close() {
        if (closed) return
        closed = true
        hide()
    }
}

/** Custom drawing keeps arrow color and labels in the warm HxEgine palette, no effects. */
private fun drawArrows(
    canvas: Canvas,
    width: Int,
    height: Int,
    boardLeft: Int,
    boardTop: Int,
    arrows: List<MoveArrow>,
    look: ArrowLook,
    density: Float,
) {
    if (width <= 0 || height <= 0 || arrows.isEmpty()) return
    val stroke = max(4f * density, min(width, height) * 0.017f) * look.thickness
    val headLength = stroke * 3.1f
    val headHalf = stroke * 2.15f
    val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.rgb(246, 234, 231)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        textAlign = Paint.Align.CENTER
        textSize = max(11f * density, (min(width, height) * 0.033f).coerceAtMost(20f * density))
    }
    val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    val headPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.rgb(33, 22, 23)
    }
    val labelBorder = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = max(1.5f * density, density)
        color = Color.rgb(74, 45, 47)
    }
    val fontSize = textPaint.textSize
    val padH = fontSize * 0.42f
    val padV = fontSize * 0.22f
    val label = RectF()
    val head = Path()
    val arrowColors = candidateArrowColors(look.color)
    // Draw lower-ranked arrows first so the best move stays on top.
    for (index in arrows.indices.reversed()) {
        val arrow = arrows[index]
        val x1 = arrow.x1 - boardLeft
        val y1 = arrow.y1 - boardTop
        val x2 = arrow.x2 - boardLeft
        val y2 = arrow.y2 - boardTop
        val dx = x2 - x1
        val dy = y2 - y1
        val length = hypot(dx, dy)
        if (length < 1f) continue
        val ux = dx / length
        val uy = dy / length
        val color = arrowColors[index % arrowColors.size]
        labelBorder.color = color
        val start = min(length * 0.16f, stroke * 2.2f)
        val end = max(start + 1f, length - headLength * 0.82f)
        val ax = x1 + ux * start
        val ay = y1 + uy * start
        val bx = x1 + ux * end
        val by = y1 + uy * end
        linePaint.color = color
        linePaint.strokeWidth = stroke * (if (index == 0) 1.15f else 1f)
        linePaint.pathEffect = if (look.style == "dashed") {
            DashPathEffect(floatArrayOf(stroke * 2.4f, stroke * 1.6f), 0f)
        } else {
            null
        }
        headPaint.color = color
        headPaint.style = if (look.style == "outline") Paint.Style.STROKE else Paint.Style.FILL
        headPaint.strokeWidth = if (look.style == "outline") max(1.5f * density, stroke * 0.55f) else 0f
        headPaint.strokeJoin = Paint.Join.ROUND
        canvas.drawLine(ax, ay, bx, by, linePaint)
        val tipX = x1 + ux * (length - stroke * 0.35f)
        val tipY = y1 + uy * (length - stroke * 0.35f)
        val baseX = tipX - ux * headLength
        val baseY = tipY - uy * headLength
        val perpX = -uy
        val perpY = ux
        head.reset()
        head.moveTo(tipX, tipY)
        head.lineTo(baseX + perpX * headHalf, baseY + perpY * headHalf)
        head.lineTo(baseX - perpX * headHalf, baseY - perpY * headHalf)
        head.close()
        canvas.drawPath(head, headPaint)
        val text = "${arrow.probability}%"
        val boxW = textPaint.measureText(text) + padH * 2f
        val boxH = fontSize + padV * 2f
        val midX = x1 + dx * 0.5f
        val midY = y1 + dy * 0.5f
        val side = if (index % 2 == 0) 1f else -1f
        val shift = stroke * 2.1f + boxH * 0.45f
        var left = midX + perpX * shift * side - boxW / 2f
        var top = midY + perpY * shift * side - boxH / 2f
        left = left.coerceIn(2f * density, (width - boxW - 2f * density).coerceAtLeast(2f * density))
        top = top.coerceIn(2f * density, (height - boxH - 2f * density).coerceAtLeast(2f * density))
        label.set(left, top, left + boxW, top + boxH)
        val corner = min(boxH * 0.32f, 9f * density)
        canvas.drawRoundRect(label, corner, corner, labelPaint)
        canvas.drawRoundRect(label, corner, corner, labelBorder)
        val baseline = top + boxH / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
        canvas.drawText(text, left + boxW / 2f, baseline, textPaint)
    }
}

/** Displays the prepared arrow bitmap at the exact layer alpha sent to the Rust bridge. */
private class ArrowView(context: Context) : View(context) {
    private var layer: Bitmap? = null
    private val paint = Paint().apply {
        isAntiAlias = false
        isFilterBitmap = false
        alpha = ARROW_LAYER_ALPHA
    }

    fun setLayer(bitmap: Bitmap?, layerAlpha: Int = ARROW_LAYER_ALPHA) {
        val previous = layer
        layer = bitmap
        paint.alpha = layerAlpha.coerceIn(1, 255)
        if (previous != null && previous !== bitmap && !previous.isRecycled) previous.recycle()
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        layer?.let { canvas.drawBitmap(it, 0f, 0f, paint) }
    }
}
