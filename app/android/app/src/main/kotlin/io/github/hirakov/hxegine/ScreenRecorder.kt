package io.github.hirakov.hxegine

import android.content.Context
import android.media.Image
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES20
import android.os.Handler
import android.view.Surface
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.TimeUnit

/**
 * Encodes the already-captured MediaProjection RGBA frames to an H.264 MP4 through a
 * MediaCodec input surface. All methods run on the projection frame handler thread so the
 * frame buffers and EGL context have one owner and shutdown is ordered before the reader closes.
 */
internal class ScreenRecorder(
    context: Context,
    private val inputWidth: Int,
    private val inputHeight: Int,
    private val handler: Handler,
) {
    val outputName: String = recordingFileName()
    private val tempFile = File(
        File(context.cacheDir, "recordings").apply { mkdirs() },
        "pending-${System.nanoTime()}.mp4",
    )

    @Volatile var failure: String? = null
        private set
    val hasFrames: Boolean get() = textureReady
    val error: String? get() = failure

    private var codec: MediaCodec? = null
    private var inputSurface: Surface? = null
    private var muxer: MediaMuxer? = null
    private var muxerTrack = -1
    private var muxerStarted = false
    private var samplesWritten = 0

    private var eglDisplay: EGLDisplay = EGL14.EGL_NO_DISPLAY
    private var eglContext: EGLContext = EGL14.EGL_NO_CONTEXT
    private var eglSurface: EGLSurface = EGL14.EGL_NO_SURFACE

    private var program = 0
    private var texture = 0
    private var aPosition = 0
    private var aTexCoord = 0
    private var uTexture = 0
    private var positionBuffer: FloatBuffer? = null
    private var texCoordBuffer: FloatBuffer? = null
    private var uploadBuffer: ByteBuffer? = null

    private var recordingWidth = 0
    private var recordingHeight = 0
    private var startNanos = 0L
    private var lastPresentNanos = 0L
    @Volatile private var textureReady = false
    private var started = false
    private var finished = false
    private val bufferInfo = MediaCodec.BufferInfo()

    private val heartbeat = object : Runnable {
        override fun run() {
            if (!started || finished) return
            try {
                val now = System.nanoTime()
                if (textureReady && now - lastPresentNanos >= FRAME_INTERVAL_NANOS) {
                    present(now)
                    drain(endOfStream = false)
                }
            } catch (error: Exception) {
                if (failure == null) {
                    failure = error.message ?: error.javaClass.simpleName
                }
                return
            }
            if (started && !finished) handler.postDelayed(this, HEARTBEAT_MS)
        }
    }

    fun start() {
        check(!started && !finished) { "Recorder already used" }
        try {
            val dimensions = recordingDimensions(inputWidth, inputHeight)
            recordingWidth = dimensions.first
            recordingHeight = dimensions.second
            tempFile.parentFile?.mkdirs()
            if (tempFile.exists()) tempFile.delete()

            val format = MediaFormat.createVideoFormat(
                MediaFormat.MIMETYPE_VIDEO_AVC,
                recordingWidth,
                recordingHeight,
            ).apply {
                setInteger(
                    MediaFormat.KEY_COLOR_FORMAT,
                    MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface,
                )
                setInteger(
                    MediaFormat.KEY_BIT_RATE,
                    recordingBitRate(recordingWidth, recordingHeight),
                )
                setInteger(MediaFormat.KEY_FRAME_RATE, TARGET_FRAME_RATE)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
            }
            val encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
            codec = encoder
            encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            inputSurface = encoder.createInputSurface()
            encoder.start()
            muxer = MediaMuxer(tempFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            setupEgl()
            startNanos = 0L
            lastPresentNanos = 0L
            finished = false
            started = true
            handler.postDelayed(heartbeat, HEARTBEAT_MS)
        } catch (error: Exception) {
            if (failure == null) failure = error.message ?: error.javaClass.simpleName
            finished = true
            started = false
            handler.removeCallbacks(heartbeat)
            releaseEgl()
            releaseCodecAndMuxer(stopMuxer = false)
            tempFile.delete()
            throw error
        }
    }

    /** Offers a captured RGBA frame. The caller owns and closes the Image after this returns. */
    fun capture(image: Image) {
        if (!started || finished) return
        val now = System.nanoTime()
        if (lastPresentNanos != 0L && now - lastPresentNanos < FRAME_INTERVAL_NANOS) return
        uploadTexture(image)
        present(now)
        drain(endOfStream = false)
    }

    /**
     * Stops the encoder, finalizes the MP4, and returns the temporary file when at least one
     * sample was written. Call [error] for a failure reason when this returns null.
     */
    fun finish(): File? {
        if (finished) return tempFile.takeIf { samplesWritten > 0 && it.isFile && it.length() > 0L }
        finished = true
        started = false
        handler.removeCallbacks(heartbeat)
        if (failure == null) {
            try {
                codec?.signalEndOfInputStream()
                drain(endOfStream = true)
            } catch (error: Exception) {
                if (failure == null) failure = error.message ?: error.javaClass.simpleName
            }
        }
        releaseEgl()
        releaseCodecAndMuxer(stopMuxer = true)
        val usable = failure == null && samplesWritten > 0 && tempFile.isFile && tempFile.length() > 0L
        if (!usable) {
            tempFile.delete()
            if (failure == null) failure = "Recording was too short to save"
            return null
        }
        return tempFile
    }

    /** Discards the current recording after an unrecoverable capture or encoder error. */
    fun abort(): String? {
        if (!finished) {
            finished = true
            started = false
            handler.removeCallbacks(heartbeat)
            releaseEgl()
            releaseCodecAndMuxer(stopMuxer = false)
        }
        tempFile.delete()
        return failure ?: "Recording failed"
    }

    private fun setupEgl() {
        val surface = checkNotNull(inputSurface) { "Encoder input surface is missing" }
        eglDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        check(eglDisplay != EGL14.EGL_NO_DISPLAY) { "No EGL display" }
        val version = IntArray(2)
        check(EGL14.eglInitialize(eglDisplay, version, 0, version, 1)) { "EGL initialize failed" }

        val config = chooseConfig()
        eglContext = EGL14.eglCreateContext(
            eglDisplay,
            config,
            EGL14.EGL_NO_CONTEXT,
            intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE),
            0,
        )
        check(eglContext != EGL14.EGL_NO_CONTEXT) { "EGL context creation failed" }
        eglSurface = EGL14.eglCreateWindowSurface(
            eglDisplay,
            config,
            surface,
            intArrayOf(EGL14.EGL_NONE),
            0,
        )
        check(eglSurface != EGL14.EGL_NO_SURFACE) { "EGL encoder surface creation failed" }
        check(EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)) {
            "EGL make-current failed"
        }
        GLES20.glViewport(0, 0, recordingWidth, recordingHeight)
        GLES20.glDisable(GLES20.GL_BLEND)
        GLES20.glDisable(GLES20.GL_DEPTH_TEST)
        GLES20.glPixelStorei(GLES20.GL_UNPACK_ALIGNMENT, 1)

        program = createProgram()
        aPosition = GLES20.glGetAttribLocation(program, "aPosition")
        aTexCoord = GLES20.glGetAttribLocation(program, "aTexCoord")
        uTexture = GLES20.glGetUniformLocation(program, "uTexture")
        check(aPosition >= 0 && aTexCoord >= 0 && uTexture >= 0) { "Shader handles unavailable" }
        positionBuffer = floatBuffer(
            floatArrayOf(
                -1f, -1f,
                1f, -1f,
                -1f, 1f,
                1f, 1f,
            ),
        )
        // The captured image is uploaded top row first. Flip V so the top row lands at the
        // top of the encoder surface instead of the bottom.
        texCoordBuffer = floatBuffer(
            floatArrayOf(
                0f, 1f,
                1f, 1f,
                0f, 0f,
                1f, 0f,
            ),
        )

        val textures = IntArray(1)
        GLES20.glGenTextures(1, textures, 0)
        texture = textures[0]
        check(texture != 0) { "Texture creation failed" }
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texture)
        GLES20.glTexParameteri(
            GLES20.GL_TEXTURE_2D,
            GLES20.GL_TEXTURE_MIN_FILTER,
            GLES20.GL_LINEAR,
        )
        GLES20.glTexParameteri(
            GLES20.GL_TEXTURE_2D,
            GLES20.GL_TEXTURE_MAG_FILTER,
            GLES20.GL_LINEAR,
        )
        GLES20.glTexParameteri(
            GLES20.GL_TEXTURE_2D,
            GLES20.GL_TEXTURE_WRAP_S,
            GLES20.GL_CLAMP_TO_EDGE,
        )
        GLES20.glTexParameteri(
            GLES20.GL_TEXTURE_2D,
            GLES20.GL_TEXTURE_WRAP_T,
            GLES20.GL_CLAMP_TO_EDGE,
        )
        GLES20.glTexImage2D(
            GLES20.GL_TEXTURE_2D,
            0,
            GLES20.GL_RGBA,
            inputWidth,
            inputHeight,
            0,
            GLES20.GL_RGBA,
            GLES20.GL_UNSIGNED_BYTE,
            null,
        )
        GLES20.glUseProgram(program)
        val positions = checkNotNull(positionBuffer)
        val texCoords = checkNotNull(texCoordBuffer)
        positions.position(0)
        texCoords.position(0)
        GLES20.glEnableVertexAttribArray(aPosition)
        GLES20.glVertexAttribPointer(aPosition, 2, GLES20.GL_FLOAT, false, 0, positions)
        GLES20.glEnableVertexAttribArray(aTexCoord)
        GLES20.glVertexAttribPointer(aTexCoord, 2, GLES20.GL_FLOAT, false, 0, texCoords)
        textureReady = false
    }

    private fun chooseConfig(): EGLConfig {
        // EGL_RECORDABLE_ANDROID tells the driver the surface feeds a MediaCodec encoder.
        val withAlpha = intArrayOf(
            EGL14.EGL_RED_SIZE, 8,
            EGL14.EGL_GREEN_SIZE, 8,
            EGL14.EGL_BLUE_SIZE, 8,
            EGL14.EGL_ALPHA_SIZE, 8,
            EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
            EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT,
            EGL_RECORDABLE_ANDROID, 1,
            EGL14.EGL_NONE,
        )
        val withoutAlpha = intArrayOf(
            EGL14.EGL_RED_SIZE, 8,
            EGL14.EGL_GREEN_SIZE, 8,
            EGL14.EGL_BLUE_SIZE, 8,
            EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
            EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT,
            EGL_RECORDABLE_ANDROID, 1,
            EGL14.EGL_NONE,
        )
        for (attributes in listOf(withAlpha, withoutAlpha)) {
            val configs = arrayOfNulls<EGLConfig>(1)
            val count = IntArray(1)
            val found = EGL14.eglChooseConfig(
                eglDisplay,
                attributes,
                0,
                configs,
                0,
                configs.size,
                count,
                0,
            )
            if (found && count[0] > 0 && configs[0] != null) return configs[0]!!
        }
        error("No suitable EGL configuration for the encoder")
    }

    private fun createProgram(): Int {
        val vertex = loadShader(
            GLES20.GL_VERTEX_SHADER,
            """
            attribute vec4 aPosition;
            attribute vec2 aTexCoord;
            varying vec2 vTexCoord;
            void main() {
                gl_Position = aPosition;
                vTexCoord = aTexCoord;
            }
            """.trimIndent(),
        )
        val fragment = loadShader(
            GLES20.GL_FRAGMENT_SHADER,
            """
            precision mediump float;
            varying vec2 vTexCoord;
            uniform sampler2D uTexture;
            void main() {
                gl_FragColor = texture2D(uTexture, vTexCoord);
            }
            """.trimIndent(),
        )
        val result = GLES20.glCreateProgram()
        check(result != 0) { "Shader program creation failed" }
        GLES20.glAttachShader(result, vertex)
        GLES20.glAttachShader(result, fragment)
        GLES20.glLinkProgram(result)
        val status = IntArray(1)
        GLES20.glGetProgramiv(result, GLES20.GL_LINK_STATUS, status, 0)
        GLES20.glDeleteShader(vertex)
        GLES20.glDeleteShader(fragment)
        if (status[0] == 0) {
            val log = GLES20.glGetProgramInfoLog(result)
            GLES20.glDeleteProgram(result)
            error("Shader link failed: $log")
        }
        return result
    }

    private fun loadShader(type: Int, source: String): Int {
        val shader = GLES20.glCreateShader(type)
        check(shader != 0) { "Shader creation failed" }
        GLES20.glShaderSource(shader, source)
        GLES20.glCompileShader(shader)
        val status = IntArray(1)
        GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, status, 0)
        if (status[0] == 0) {
            val log = GLES20.glGetShaderInfoLog(shader)
            GLES20.glDeleteShader(shader)
            error("Shader compile failed: $log")
        }
        return shader
    }

    private fun floatBuffer(values: FloatArray): FloatBuffer =
        ByteBuffer.allocateDirect(values.size * 4)
            .order(ByteOrder.nativeOrder())
            .asFloatBuffer()
            .apply {
                put(values)
                position(0)
            }

    private fun uploadTexture(image: Image) {
        val plane = image.planes.firstOrNull() ?: error("Captured image has no RGBA plane")
        val width = image.width
        val height = image.height
        check(width == inputWidth && height == inputHeight) { "Capture size changed during recording" }
        val tightRow = width * 4
        val src = plane.buffer.duplicate()
        src.clear()
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texture)
        if (plane.pixelStride == 4 && plane.rowStride == tightRow) {
            val needed = tightRow * height
            check(src.capacity() >= needed) { "Captured RGBA buffer is too small" }
            src.limit(needed)
            GLES20.glTexSubImage2D(
                GLES20.GL_TEXTURE_2D,
                0,
                0,
                0,
                width,
                height,
                GLES20.GL_RGBA,
                GLES20.GL_UNSIGNED_BYTE,
                src,
            )
        } else {
            val needed = tightRow * height
            check(plane.rowStride * height <= src.capacity() || plane.pixelStride != 4) {
                "Captured RGBA stride exceeds buffer"
            }
            val dst = uploadBuffer ?: ByteBuffer.allocateDirect(needed)
                .order(ByteOrder.nativeOrder())
                .also { uploadBuffer = it }
            dst.clear()
            if (plane.pixelStride == 4) {
                for (row in 0 until height) {
                    src.limit(src.capacity())
                    src.position(row * plane.rowStride)
                    src.limit(row * plane.rowStride + tightRow)
                    dst.put(src)
                }
            } else {
                val packedRow = ByteArray(tightRow)
                for (row in 0 until height) {
                    val rowStart = row * plane.rowStride
                    for (column in 0 until width) {
                        val base = rowStart + column * plane.pixelStride
                        val target = column * 4
                        packedRow[target] = src.get(base)
                        packedRow[target + 1] = src.get(base + 1)
                        packedRow[target + 2] = src.get(base + 2)
                        packedRow[target + 3] = src.get(base + 3)
                    }
                    dst.put(packedRow)
                }
            }
            dst.flip()
            GLES20.glTexSubImage2D(
                GLES20.GL_TEXTURE_2D,
                0,
                0,
                0,
                width,
                height,
                GLES20.GL_RGBA,
                GLES20.GL_UNSIGNED_BYTE,
                dst,
            )
        }
        textureReady = true
    }

    private fun present(nowNanos: Long) {
        GLES20.glViewport(0, 0, recordingWidth, recordingHeight)
        GLES20.glUseProgram(program)
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texture)
        GLES20.glUniform1i(uTexture, 0)
        val positions = checkNotNull(positionBuffer)
        val texCoords = checkNotNull(texCoordBuffer)
        positions.position(0)
        texCoords.position(0)
        GLES20.glEnableVertexAttribArray(aPosition)
        GLES20.glVertexAttribPointer(aPosition, 2, GLES20.GL_FLOAT, false, 0, positions)
        GLES20.glEnableVertexAttribArray(aTexCoord)
        GLES20.glVertexAttribPointer(aTexCoord, 2, GLES20.GL_FLOAT, false, 0, texCoords)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
        val error = GLES20.glGetError()
        check(error == GLES20.GL_NO_ERROR) { "OpenGL draw failed: $error" }
        if (startNanos == 0L) startNanos = nowNanos
        val presentationTime = (nowNanos - startNanos).coerceAtLeast(0L)
        EGLExt.eglPresentationTimeANDROID(eglDisplay, eglSurface, presentationTime)
        check(EGL14.eglSwapBuffers(eglDisplay, eglSurface)) {
            "Encoder surface swap failed: ${EGL14.eglGetError()}"
        }
        lastPresentNanos = nowNanos
    }

    private fun drain(endOfStream: Boolean) {
        val encoder = codec ?: return
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(1500)
        while (true) {
            val timeoutUs = if (endOfStream) 10_000L else 0L
            val index = encoder.dequeueOutputBuffer(bufferInfo, timeoutUs)
            when {
                index == MediaCodec.INFO_TRY_AGAIN_LATER -> {
                    if (!endOfStream) return
                    if (System.nanoTime() >= deadline) return
                }
                index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    check(!muxerStarted) { "Encoder output format changed twice" }
                    val target = checkNotNull(muxer) { "Recording output is unavailable" }
                    muxerTrack = target.addTrack(encoder.outputFormat)
                    target.start()
                    muxerStarted = true
                }
                index == MediaCodec.INFO_OUTPUT_BUFFERS_CHANGED -> Unit
                index >= 0 -> {
                    val buffer = encoder.getOutputBuffer(index)
                    val flags = bufferInfo.flags
                    val size = if ((flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) 0 else bufferInfo.size
                    if (size > 0 && buffer != null) {
                        check(muxerStarted) { "Encoder produced data before its format" }
                        buffer.position(bufferInfo.offset)
                        buffer.limit(bufferInfo.offset + size)
                        checkNotNull(muxer).writeSampleData(muxerTrack, buffer, bufferInfo)
                        samplesWritten++
                    }
                    encoder.releaseOutputBuffer(index, false)
                    if ((flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return
                }
                else -> error("Encoder output failed: $index")
            }
        }
    }

    private fun releaseEgl() {
        if (eglDisplay != EGL14.EGL_NO_DISPLAY) {
            if (eglContext != EGL14.EGL_NO_CONTEXT) {
                if (texture != 0) {
                    runCatching { GLES20.glDeleteTextures(1, intArrayOf(texture), 0) }
                    texture = 0
                }
                if (program != 0) {
                    runCatching { GLES20.glDeleteProgram(program) }
                    program = 0
                }
            }
            EGL14.eglMakeCurrent(
                eglDisplay,
                EGL14.EGL_NO_SURFACE,
                EGL14.EGL_NO_SURFACE,
                EGL14.EGL_NO_CONTEXT,
            )
            if (eglSurface != EGL14.EGL_NO_SURFACE) {
                EGL14.eglDestroySurface(eglDisplay, eglSurface)
                eglSurface = EGL14.EGL_NO_SURFACE
            }
            if (eglContext != EGL14.EGL_NO_CONTEXT) {
                EGL14.eglDestroyContext(eglDisplay, eglContext)
                eglContext = EGL14.EGL_NO_CONTEXT
            }
            EGL14.eglReleaseThread()
            EGL14.eglTerminate(eglDisplay)
            eglDisplay = EGL14.EGL_NO_DISPLAY
        }
        texture = 0
        program = 0
    }

    private fun releaseCodecAndMuxer(stopMuxer: Boolean) {
        inputSurface?.let { surface -> runCatching { surface.release() } }
        inputSurface = null
        val encoder = codec
        codec = null
        encoder?.let {
            runCatching { it.stop() }
            runCatching { it.release() }
        }
        val output = muxer
        muxer = null
        output?.let {
            if (muxerStarted && stopMuxer) {
                runCatching { it.stop() }.onFailure { error ->
                    if (failure == null) failure = error.message ?: error.javaClass.simpleName
                }
            }
            runCatching { it.release() }
        }
        muxerStarted = false
    }

    companion object {
        private const val TARGET_FRAME_RATE = 30
        private const val FRAME_INTERVAL_NANOS = 33_000_000L
        private const val HEARTBEAT_MS = 100L
        private const val EGL_RECORDABLE_ANDROID = 0x3142
    }
}
