package io.github.hirakov.hxegine

import org.junit.Assert.assertEquals
import org.junit.Test

class OverlaySettingsTest {
    @Test
    fun arrowSlidersMatchDocumentedSteps() {
        assertEquals(0.6, arrowThicknessAt(0), 0.0)
        assertEquals(1.0, arrowThicknessAt(4), 0.0)
        assertEquals(2.0, arrowThicknessAt(14), 0.0)
        assertEquals(2.0, arrowThicknessAt(99), 0.0)
        assertEquals(14, arrowThicknessProgress(2.0))
        assertEquals(0, arrowThicknessProgress(0.1))
        assertEquals(14, arrowThicknessProgress(3.0))

        assertEquals(0.2, arrowOpacityAt(0), 0.0)
        assertEquals(0.8, arrowOpacityAt(6), 0.0)
        assertEquals(1.0, arrowOpacityAt(8), 0.0)
        assertEquals(8, arrowOpacityProgress(1.5))
        assertEquals(6, arrowOpacityProgress(0.8))
        assertEquals(0, arrowOpacityProgress(0.0))
    }

    @Test
    fun humanDelaySlidersCoverUpToFifteenSeconds() {
        assertEquals(0.0, humanDelayAt(0), 0.0)
        assertEquals(0.8, humanDelayAt(8), 0.0)
        assertEquals(15.0, humanDelayAt(150), 0.0)
        assertEquals(15.0, humanDelayAt(999), 0.0)
        assertEquals(8, humanDelayProgress(0.8))
        assertEquals(150, humanDelayProgress(99.0))
        assertEquals(0, humanDelayProgress(-2.0))
    }

    @Test
    fun humanFractionSlidersUseTwentiethSteps() {
        assertEquals(0.0, humanFractionAt(0), 0.0)
        assertEquals(0.2, humanFractionAt(4), 0.0)
        assertEquals(1.0, humanFractionAt(20), 0.0)
        assertEquals(4, humanFractionProgress(0.2))
        assertEquals(20, humanFractionProgress(2.0))
        assertEquals(0, humanFractionProgress(-1.0))
    }

    @Test
    fun delayPairStaysOrderedWhenSlidersCross() {
        assertEquals(5.0 to 5.0, humanDelayPair(true, 5.0, 3.0))
        assertEquals(1.0 to 3.0, humanDelayPair(true, 1.0, 3.0))
        assertEquals(2.0 to 2.0, humanDelayPair(false, 2.0, 4.0))
        assertEquals(1.0 to 4.0, humanDelayPair(false, 4.0, 1.0))
        assertEquals(15.0 to 15.0, humanDelayPair(true, 99.0, 3.0))
        assertEquals(0.0 to 0.0, humanDelayPair(false, -5.0, 2.0))
    }
}
