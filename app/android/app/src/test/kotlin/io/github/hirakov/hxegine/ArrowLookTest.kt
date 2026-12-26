package io.github.hirakov.hxegine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ArrowLookTest {
    @Test
    fun arrowLimitCapsCandidatesBetweenOneAndThree() {
        assertEquals(1, arrowLimit(-4))
        assertEquals(1, arrowLimit(0))
        assertEquals(1, arrowLimit(1))
        assertEquals(2, arrowLimit(2))
        assertEquals(3, arrowLimit(3))
        assertEquals(3, arrowLimit(9))
    }

    @Test
    fun arrowAppearanceValuesFallBackAndClampToDocumentedRanges() {
        assertEquals(2f, arrowThickness(3.5), 0f)
        assertEquals(0.6f, arrowThickness(0.1), 0f)
        assertEquals(1f, arrowThickness(Double.NaN), 0f)
        assertEquals(0.2f, arrowOpacity(0.01), 0f)
        assertEquals(1f, arrowOpacity(4.0), 0f)
        assertEquals(0.8f, arrowOpacity(Double.POSITIVE_INFINITY), 0f)
        assertEquals("dashed", arrowStyleOrSolid("dashed"))
        assertEquals("outline", arrowStyleOrSolid("outline"))
        assertEquals("solid", arrowStyleOrSolid("dotted"))
        assertEquals("solid", arrowStyleOrSolid(null))
    }

    @Test
    fun arrowLayerAlphaTracksOpacityWithoutBecomingOpaque() {
        assertEquals(51, arrowLayerAlpha(0.2f))
        assertEquals(204, arrowLayerAlpha(0.8f))
        assertEquals(250, arrowLayerAlpha(1.0f))
        assertEquals(51, arrowLayerAlpha(0.01f))
        assertEquals(250, arrowLayerAlpha(2.0f))
    }

    @Test
    fun publishedAlphaCombinesPixelAndLayerAlpha() {
        assertEquals(204, blendedArrowAlpha(255, 204))
        assertEquals(120, blendedArrowAlpha(255, 120))
        assertEquals(102, blendedArrowAlpha(128, 204))
        assertEquals(1, blendedArrowAlpha(1, 51))
        assertEquals(0, blendedArrowAlpha(0, 204))
        assertEquals(0, blendedArrowAlpha(255, 0))
        assertEquals(250, blendedArrowAlpha(255, 300))
    }

    private fun distanceSq(first: Int, second: Int): Int {
        val dr = ((first shr 16) and 0xFF) - ((second shr 16) and 0xFF)
        val dg = ((first shr 8) and 0xFF) - ((second shr 8) and 0xFF)
        val db = (first and 0xFF) - (second and 0xFF)
        return dr * dr + dg * dg + db * db
    }

    @Test
    fun candidateArrowsUseThreeDistinguishableColors() {
        val base = 0xFFC94A40.toInt()
        val colors = candidateArrowColors(base)
        assertEquals(3, colors.size)
        assertEquals(base, colors[0])
        assertEquals(3, colors.toSet().size)
        for (first in 0 until colors.size) {
            for (second in first + 1 until colors.size) {
                val distance = distanceSq(colors[first], colors[second])
                assertTrue(
                    "arrow colors $first and $second are too similar: ${colors[first]} / ${colors[second]}",
                    distance >= 70 * 70
                )
            }
        }
    }

    @Test
    fun candidateArrowColorsStaySeparateForPresetAndCustomBases() {
        val bases = listOf(
            0xFFE0A13C.toInt(),
            0xFF4A9FD8.toInt(),
            0xFF5FB878.toInt(),
            0xFFB58AD8.toInt(),
            0xFFE87A8E.toInt(),
            0xFF232021.toInt(),
            0xFFF6EAE7.toInt(),
        )
        for (base in bases) {
            val colors = candidateArrowColors(base)
            assertEquals(3, colors.size)
            assertEquals((base and 0x00FFFFFF) or 0xFF000000.toInt(), colors[0])
            assertEquals("base $base produced duplicate colors", 3, colors.toSet().size)
            for (first in 0 until colors.size) {
                for (second in first + 1 until colors.size) {
                    val distance = distanceSq(colors[first], colors[second])
                    assertTrue(
                        "base $base produced similar colors ${colors[first]} / ${colors[second]}",
                        distance >= 70 * 70
                    )
                }
            }
        }
    }
}
