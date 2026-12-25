package io.github.hirakov.hxegine

import org.junit.Assert.assertEquals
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
}
