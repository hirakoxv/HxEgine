package io.github.hirakov.hxegine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class HumanGestureTest {
    @Test
    fun straightPathsWhenVariationIsOffOrMoveIsZeroLength() {
        assertNull(humanGestureCurve(10f, 20f, 30f, 40f, 0f, 0.5f, 0.5f, 0.5f))
        assertNull(humanGestureCurve(10f, 20f, 10f, 20f, 1f, 0.5f, 0.5f, 0.5f))
        assertNull(humanGestureCurve(Float.NaN, 20f, 30f, 40f, 1f, 0.5f, 0.5f, 0.5f))
    }

    @Test
    fun controlPointsStayBoundedAndOvershootOnlyWhenSampled() {
        val flat = humanGestureCurve(10f, 20f, 300f, 20f, 1f, 0.5f, 0.5f, 0.1f)
        assertNotNull(flat)
        val flatCurve = flat!!
        assertNull(flatCurve.settleX)
        assertEquals(20f, flatCurve.control1Y, 0.001f)
        assertEquals(20f, flatCurve.control2Y, 0.001f)
        assertEquals(300f, flatCurve.endX, 0f)
        assertEquals(20f, flatCurve.endY, 0f)
        assertTrue(flatCurve.control1X > 10f && flatCurve.control1X < 300f)
        assertTrue(flatCurve.control2X > flatCurve.control1X && flatCurve.control2X < 300f)

        val curved = humanGestureCurve(10f, 20f, 300f, 20f, 0.8f, 0.95f, 0.5f, 0.95f)
        assertNotNull(curved)
        val curve = curved!!
        val maxBend = 290f * 0.04f * 0.8f
        val maxOvershoot = 290f * 0.02f * 0.8f * 8f / 0.45f
        assertTrue(abs(curve.control1Y - 20f) <= maxBend + 0.001f)
        val settleX = curve.settleX
        assertNotNull(settleX)
        assertTrue(curve.endX > 300f)
        assertTrue(curve.endX <= 300f + maxOvershoot)
        assertTrue(settleX!! > curve.endX)
        assertEquals(20f, curve.endY, maxOvershoot * 0.5f)
        assertEquals(20f, curve.settleY!!, maxOvershoot * 0.75f)
    }

    @Test
    fun verticalDragsBendSidewaysOnly() {
        val curved = humanGestureCurve(50f, 100f, 50f, 400f, 0.5f, 1f, 0.5f, 0.2f)
        assertNotNull(curved)
        val curve = curved!!
        assertTrue(curve.control1X < 50f)
        assertTrue(curve.control2X > 50f)
        assertNull(curve.settleX)
    }
}
