package io.github.hirakov.hxegine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RecordingConfigTest {
    @Test
    fun recordingDimensionsAreEvenAndBounded() {
        assertEquals(720 to 1280, recordingDimensions(1080, 1920))
        assertEquals(720 to 1600, recordingDimensions(1440, 3200))
        assertEquals(720 to 1568, recordingDimensions(2400, 5228))
        assertEquals(720 to 1600, recordingDimensions(1080, 2400))
        assertEquals(720 to 1280, recordingDimensions(720, 1280))
        assertEquals(720 to 900, recordingDimensions(1200, 1500))
        val odd = recordingDimensions(1001, 1777)
        assertEquals(0, odd.first % 2)
        assertEquals(0, odd.second % 2)
    }

    @Test
    fun bitRateStaysInsideH264Bounds() {
        assertEquals(2_000_000, recordingBitRate(320, 480))
        assertEquals(3_686_400, recordingBitRate(720, 1280))
        assertEquals(8_294_400, recordingBitRate(1080, 1920))
        assertEquals(9_000_000, recordingBitRate(2000, 2000))
    }

    @Test
    fun filenameAndElapsedLabelsAreStable() {
        val name = recordingFileName(0L)
        assertTrue(name.matches(Regex("HxEgine-recording-\\d{8}-\\d{6}\\.mp4")))
        assertEquals("0:00", formatRecordingElapsed(0))
        assertEquals("1:05", formatRecordingElapsed(65_999))
        assertEquals("59:59", formatRecordingElapsed(3_599_000))
        assertEquals("1:00:00", formatRecordingElapsed(3_600_000))
        assertEquals("0:00", formatRecordingElapsed(-50))
    }
}
