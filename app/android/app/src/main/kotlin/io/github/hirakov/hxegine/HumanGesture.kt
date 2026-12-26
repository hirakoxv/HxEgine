package io.github.hirakov.hxegine

import kotlin.math.hypot
import kotlin.math.min

/** Cubic drag path plus an optional short correction back to the exact destination. */
internal data class HumanGestureCurve(
    val control1X: Float,
    val control1Y: Float,
    val control2X: Float,
    val control2Y: Float,
    val endX: Float,
    val endY: Float,
    val settleX: Float? = null,
    val settleY: Float? = null,
)

private fun clampUnit(value: Float): Float = if (value.isFinite()) value.coerceIn(0f, 1f) else 0.5f

/**
 * Builds a bounded, human-looking drag curve from independent random samples in [0, 1].
 * Returns null for zero variation or a zero-length move so callers keep the straight path.
 */
internal fun humanGestureCurve(
    x1: Float,
    y1: Float,
    x2: Float,
    y2: Float,
    variation: Float,
    bendSample: Float,
    alongSample: Float,
    settleSample: Float,
): HumanGestureCurve? {
    if (!x1.isFinite() || !y1.isFinite() || !x2.isFinite() || !y2.isFinite()) return null
    if (!variation.isFinite()) return null
    val v = variation.coerceIn(0f, 1f)
    val dx = x2 - x1
    val dy = y2 - y1
    val distance = hypot(dx, dy)
    if (v <= 0f || distance <= 0.001f) return null
    val unitX = dx / distance
    val unitY = dy / distance
    val normalX = -unitY
    val normalY = unitX
    val bend = (clampUnit(bendSample) * 2f - 1f) * distance * 0.04f * v
    val along = clampUnit(alongSample)
    val firstT = 0.32f + (along - 0.5f) * 0.10f * v
    val secondT = 0.68f + (along - 0.5f) * 0.10f * v
    val settle = clampUnit(settleSample)
    val secondBend = -(0.35f + 0.45f * settle) * bend
    val control1X = x1 + dx * firstT + normalX * bend
    val control1Y = y1 + dy * firstT + normalY * bend
    val control2X = x1 + dx * secondT + normalX * secondBend
    val control2Y = y1 + dy * secondT + normalY * secondBend
    // Only a subset of drags overshoots a little, then settles back onto the destination.
    val overshoot = if (settle > 0.55f) {
        min(distance * 0.02f, 6f) * v * ((settle - 0.55f) / 0.45f)
    } else {
        0f
    }
    if (overshoot < 0.35f) {
        return HumanGestureCurve(control1X, control1Y, control2X, control2Y, x2, y2)
    }
    val side = (clampUnit(bendSample + 0.37f) * 2f - 1f) * overshoot * 0.35f
    val endX = x2 + unitX * overshoot + normalX * side
    val endY = y2 + unitY * overshoot + normalY * side
    // The correction starts at the overshoot point, eases slightly further out and returns.
    val settleX = endX + unitX * overshoot * 0.6f - normalX * side * 0.5f
    val settleY = endY + unitY * overshoot * 0.6f - normalY * side * 0.5f
    return HumanGestureCurve(
        control1X,
        control1Y,
        control2X,
        control2Y,
        endX,
        endY,
        settleX,
        settleY,
    )
}
