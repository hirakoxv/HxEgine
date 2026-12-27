package io.github.hirakov.hxegine

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Even, H.264-friendly dimensions capped at a 720p-class short side and 1600 long side. */
internal fun recordingDimensions(width: Int, height: Int): Pair<Int, Int> {
    require(width > 0 && height > 0) { "Invalid capture dimensions" }
    val shortSide = min(width, height)
    val longSide = max(width, height)
    val scale = minOf(
        1.0,
        720.0 / shortSide,
        1600.0 / longSide,
    )
    fun even(value: Double): Int {
        val rounded = value.roundToInt().coerceAtLeast(2)
        return if (rounded % 2 == 0) rounded else rounded - 1
    }
    return even(width * scale) to even(height * scale)
}

internal fun recordingBitRate(width: Int, height: Int): Int =
    (width.toLong() * height * 4L).coerceIn(2_000_000L, 9_000_000L).toInt()

internal fun recordingFileName(timestampMs: Long = System.currentTimeMillis()): String {
    val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date(timestampMs))
    return "HxEgine-recording-$stamp.mp4"
}

internal fun formatRecordingElapsed(elapsedMs: Long): String {
    val totalSeconds = elapsedMs.coerceAtLeast(0L) / 1000L
    val seconds = totalSeconds % 60L
    val minutes = (totalSeconds / 60L) % 60L
    val hours = totalSeconds / 3600L
    return if (hours > 0) {
        String.format(Locale.US, "%d:%02d:%02d", hours, minutes, seconds)
    } else {
        String.format(Locale.US, "%d:%02d", minutes, seconds)
    }
}
