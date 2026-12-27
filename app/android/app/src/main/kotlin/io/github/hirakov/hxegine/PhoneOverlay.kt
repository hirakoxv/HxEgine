package io.github.hirakov.hxegine

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.BitmapFactory
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.text.TextUtils
import android.view.*
import android.widget.Button
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

internal fun fixed1(value: Double): String = String.format(Locale.US, "%.1f", value)

internal fun arrowThicknessAt(progress: Int): Double =
    ((0.6 + progress.coerceIn(0, 14) * 0.1) * 10.0).roundToInt() / 10.0

internal fun arrowThicknessProgress(value: Double): Int =
    ((value.coerceIn(0.6, 2.0) - 0.6) * 10.0).roundToInt().coerceIn(0, 14)

internal fun arrowOpacityAt(progress: Int): Double =
    ((0.2 + progress.coerceIn(0, 8) * 0.1) * 10.0).roundToInt() / 10.0

internal fun arrowOpacityProgress(value: Double): Int =
    ((value.coerceIn(0.2, 1.0) - 0.2) * 10.0).roundToInt().coerceIn(0, 8)

internal fun humanDelayAt(progress: Int): Double = progress.coerceIn(0, 150) / 10.0

internal fun humanDelayProgress(seconds: Double): Int =
    (seconds.coerceIn(0.0, 15.0) * 10.0).roundToInt().coerceIn(0, 150)

internal fun humanFractionAt(progress: Int): Double = progress.coerceIn(0, 20) / 20.0

internal fun humanFractionProgress(value: Double): Int =
    (value.coerceIn(0.0, 1.0) * 20.0).roundToInt().coerceIn(0, 20)

internal fun streakGuardAt(progress: Int): Int = progress.coerceIn(0, 20)

internal fun restGamesAt(progress: Int): Int = progress.coerceIn(0, 50)

internal fun restSecondsAt(progress: Int): Double = progress.coerceIn(0, 24) * 5.0

internal fun restSecondsProgress(seconds: Double): Int {
    if (!seconds.isFinite()) return 0
    return (seconds / 5.0).roundToInt().coerceIn(0, 24)
}

internal fun timeControlLabel(value: String): String = when (value) {
    "bullet" -> "Bullet"
    "rapid" -> "Rapid"
    "classical" -> "Classical"
    else -> "Blitz"
}

internal fun timeControlShort(value: String): String = when (value) {
    "bullet" -> "Bul"
    "rapid" -> "Rapid"
    "classical" -> "Class"
    else -> "Blitz"
}

/** Keeps the think-delay pair ordered when either slider crosses the other. */
internal fun humanDelayPair(changedMin: Boolean, value: Double, other: Double): Pair<Double, Double> {
    val changed = value.coerceIn(0.0, 15.0)
    val existing = other.coerceIn(0.0, 15.0)
    return if (changedMin) {
        if (changed > existing) changed to changed else changed to existing
    } else {
        if (changed < existing) changed to changed else existing to changed
    }
}

/** A small native window; the full Flutter dashboard remains the settings surface. */
class PhoneOverlay(private val service: AccessibilityService) {
    private val windows = service.getSystemService(WindowManager::class.java)
    private val preferences = service.getSharedPreferences("phone_controls", 0)
    private var expanded = preferences.getBoolean("expanded", false)
    private var right = preferences.getBoolean("right", true)
    private var vertical = preferences.getFloat("vertical", 0.03f).coerceIn(0f, 1f)
    private var dragging = false
    private var closed = false
    private var layoutPending = true
    private var epoch = 0L
    private var lastBounds: Rect? = null
    private var board: Rect? = null
    private var boardEpoch = 0L
    private var state = JSONObject()
    private var bubble: ImageButton? = null
    private val bubbleLogo by lazy {
        // Decode the 1024 px app logo once at a size appropriate for the small control.
        BitmapDrawable(service.resources,BitmapFactory.decodeResource(service.resources,R.drawable.hxegine_logo,
            BitmapFactory.Options().apply {inSampleSize=4}))
    }
    private val stopIcon by lazy {service.getDrawable(R.drawable.ic_overlay_stop)}
    private var arrowSectionExpanded = preferences.getBoolean("arrow_section", false)
    private var humanSectionExpanded = preferences.getBoolean("human_section", false)
    private var sessionSectionExpanded = preferences.getBoolean("session_section", false)
    private var identity: TextView? = null
    private var side: Button? = null
    private var title: TextView? = null
    private var play: Button? = null
    private var auto: Button? = null
    private var stop: Button? = null
    private var record: Button? = null
    private var arrowsButton: Button? = null
    private var announcedSaved: String? = null
    private var announcedError: String? = null
    private var arrowHeader: LinearLayout? = null
    private var arrowSummary: TextView? = null
    private var arrowIndicator: TextView? = null
    private var arrowBody: LinearLayout? = null
    private var arrowCountButtons: List<Pair<Int, Button>> = emptyList()
    private var arrowStyleButtons: List<Pair<String, Button>> = emptyList()
    private var arrowColorSwatches: List<ColorSwatch> = emptyList()
    private data class ColorSwatch(val hex: String, val name: String, val color: Int, val view: View)
    private var arrowThicknessBar: SeekBar? = null
    private var arrowThicknessValue: TextView? = null
    private var arrowOpacityBar: SeekBar? = null
    private var arrowOpacityValue: TextView? = null
    private var arrowColorValue: TextView? = null
    private var humanHeader: LinearLayout? = null
    private var humanSummary: TextView? = null
    private var humanIndicator: TextView? = null
    private var humanBody: LinearLayout? = null
    private var humanToggle: Button? = null
    private var humanDetails: LinearLayout? = null
    private var sessionHeader: LinearLayout? = null
    private var sessionSummary: TextView? = null
    private var sessionIndicator: TextView? = null
    private var sessionBody: LinearLayout? = null
    private var humanDelayMinBar: SeekBar? = null
    private var humanDelayMaxBar: SeekBar? = null
    private var humanDelayMinValue: TextView? = null
    private var humanDelayMaxValue: TextView? = null
    private var humanPauseBar: SeekBar? = null
    private var humanPauseValue: TextView? = null
    private var humanVariationBar: SeekBar? = null
    private var humanVariationValue: TextView? = null
    private var humanGuardToggle: Button? = null
    private var humanTimeButtons: List<Pair<String, Button>> = emptyList()
    private var humanStreakBar: SeekBar? = null
    private var humanStreakValue: TextView? = null
    private var humanRestGamesBar: SeekBar? = null
    private var humanRestGamesValue: TextView? = null
    private var humanRestSecondsBar: SeekBar? = null
    private var humanRestSecondsValue: TextView? = null
    private val arrowPresets = listOf(
        Triple("#c94a40", "Brick", 0xFFC94A40.toInt()),
        Triple("#f0a39a", "Rose", 0xFFF0A39A.toInt()),
        Triple("#e8b56c", "Amber", 0xFFE8B56C.toInt()),
        Triple("#94c7a4", "Sage", 0xFF94C7A4.toInt()),
        Triple("#7fb2e5", "Sky", 0xFF7FB2E5.toInt()),
        Triple("#d6b8e8", "Lilac", 0xFFD6B8E8.toInt()),
        Triple("#f6eae7", "Chalk", 0xFFF6EAE7.toInt()),
    )
    private val arrows = ArrowOverlay(service)
    private val root = LinearLayout(service).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply { setColor(Color.rgb(33, 22, 23)); setStroke(dp(1), Color.rgb(74, 45, 47)) }
        clipToOutline = true
        elevation = 0f
    }
    // Secure overlays block the whole capture on some devices; the bridge masks our measured bounds.
    private val params = WindowManager.LayoutParams(
        dp(if (expanded) 216 else 48), WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
        PixelFormat.TRANSLUCENT
    ).apply { gravity = Gravity.TOP or Gravity.LEFT }
    init {
        render()
        windows.addView(root, params)
        root.viewTreeObserver.addOnPreDrawListener {
            val moved = !dragging && dock()
            if (!moved) publishBounds()
            !moved
        }
    }
    private fun dp(value: Int) = (value * service.resources.displayMetrics.density).roundToInt()
    @Suppress("DEPRECATION")
    private fun usable(): Rect {
        val size = if (Build.VERSION.SDK_INT >= 30) windows.maximumWindowMetrics.bounds else {
            val metrics = android.util.DisplayMetrics()
            windows.defaultDisplay.getRealMetrics(metrics)
            Rect(0, 0, metrics.widthPixels, metrics.heightPixels)
        }
        val insets = root.rootWindowInsets
        if (Build.VERSION.SDK_INT >= 30 && insets != null) {
            val bars = insets.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            return Rect(size.left+bars.left,size.top+bars.top,size.right-bars.right,size.bottom-bars.bottom)
        } else if (insets != null) {
            return Rect(size.left+insets.stableInsetLeft,size.top+insets.stableInsetTop,size.right-insets.stableInsetRight,size.bottom-insets.stableInsetBottom)
        }
        return size
    }
    private fun dock(): Boolean {
        if (closed) return false
        val safe = usable()
        val width = root.width.takeIf { it > 0 } ?: params.width
        val height = root.height.takeIf { it > 0 } ?: dp(if (expanded) 164 else 48)
        board?.let { known ->
            choosePlacement(safe, width, height, known)?.let { (targetRight, targetVertical) ->
                if (targetRight != right || abs(targetVertical - vertical) > 0.0001f) {
                    right = targetRight
                    vertical = targetVertical
                    preferences.edit().putBoolean("right", right).putFloat("vertical", vertical).apply()
                }
            }
        }
        val x = if (right) (safe.right-width).coerceAtLeast(safe.left) else safe.left
        val y = safe.top + ((safe.height()-height).coerceAtLeast(0)*vertical).roundToInt()
        if (params.x != x || params.y != y) {
            params.x=x;params.y=y;layoutPending=true
            windows.updateViewLayout(root, params)
            return true
        }
        return false
    }
    /** Pick the closest edge-docked spot that leaves the detected board completely unobstructed. */
    private fun choosePlacement(safe: Rect, width: Int, height: Int, known: Rect): Pair<Boolean, Float>? {
        val left = safe.left
        val maxX = (safe.right - width).coerceAtLeast(left)
        val maxY = (safe.bottom - height).coerceAtLeast(safe.top)
        if (width <= 0 || height <= 0) return null
        val pad = dp(6)
        val preferredY = safe.top + ((safe.height() - height).coerceAtLeast(0) * vertical).roundToInt()
        val ys = linkedSetOf(
            preferredY.coerceIn(safe.top, maxY),
            safe.top,
            maxY,
            (known.top - height - pad).coerceIn(safe.top, maxY),
            (known.bottom + pad).coerceIn(safe.top, maxY),
        )
        val preferredX = if (right) maxX else left
        var best: Pair<Boolean, Float>? = null
        var bestScore = Double.MAX_VALUE
        for (sideRight in if (right) listOf(true, false) else listOf(false, true)) {
            val x = if (sideRight) maxX else left
            if (x < safe.left || x + width > safe.right) continue
            for (y in ys) {
                if (y < safe.top || y + height > safe.bottom) continue
                val clear = x + width + pad <= known.left || x - pad >= known.right ||
                    y + height + pad <= known.top || y - pad >= known.bottom
                if (!clear) continue
                val sidePenalty = if (sideRight == right) 0.0 else 100000.0
                val score = sidePenalty + abs(x - preferredX) + abs(y - preferredY)
                if (score < bestScore) {
                    val span = (safe.height() - height).coerceAtLeast(1)
                    val targetVertical = ((y - safe.top).toFloat() / span).coerceIn(0f, 1f)
                    best = sideRight to targetVertical
                    bestScore = score
                }
            }
        }
        return best
    }
    private fun overlayBounds(): Rect? {
        if (root.width <= 0 || root.height <= 0) return null
        val point = IntArray(2)
        root.getLocationOnScreen(point)
        return Rect(point[0] - dp(2), point[1] - dp(2),
            point[0] + root.width + dp(2), point[1] + root.height + dp(2))
    }
    private fun readBoard(): Rect? {
        val current = PilotRuntime.captureEpoch
        if (current == 0L) {
            boardEpoch = 0L
            return null
        }
        if (current != boardEpoch) {
            boardEpoch = current
            board = null
        }
        val raw = try { PlatformBridge.boardBounds(current) } catch (_: Exception) { null } ?: return null
        return try {
            val bounds = JSONArray(raw)
            if (bounds.length() == 4) Rect(bounds.getInt(0), bounds.getInt(1), bounds.getInt(2), bounds.getInt(3)) else null
        } catch (_: Exception) { null }
    }
    private fun syncBoard() {
        val next = readBoard()
        board = next
        if (next == null || dragging || closed) return
        val current = overlayBounds() ?: return
        if (Rect.intersects(current, next)) dock()
    }
    private fun publishBounds() {
        if (closed) return
        val current = PilotRuntime.captureEpoch
        if (current == 0L || root.width <= 0 || root.height <= 0) return
        val point=IntArray(2);root.getLocationOnScreen(point)
        val bounds=Rect(point[0]-dp(2),point[1]-dp(2),point[0]+root.width+dp(2),point[1]+root.height+dp(2))
        if (current != epoch || bounds != lastBounds) {
            try { PlatformBridge.overlay(current,bounds.left,bounds.top,bounds.right,bounds.bottom,true) }
            catch(error: Exception) {
                layoutPending=true
                if (current==PilotRuntime.captureEpoch) PilotRuntime.stopCapture("Floating controls lost capture mapping: ${error.message}")
                return
            }
            epoch=current;lastBounds=bounds
        }
        layoutPending=false
    }
    fun inputReady() = !closed && root.isShown && !layoutPending && !dragging && epoch != 0L && epoch == PilotRuntime.captureEpoch
    private fun draggable(view: View, click: () -> Unit) {
        view.setOnClickListener { click() }
        var downX=0f;var downY=0f;var originX=0;var originY=0
        val slop=ViewConfiguration.get(service).scaledTouchSlop
        view.setOnTouchListener { target,event ->
            when(event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX=event.rawX;downY=event.rawY;originX=params.x;originY=params.y;dragging=false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx=event.rawX-downX;val dy=event.rawY-downY
                    if (!dragging && (abs(dx)>slop || abs(dy)>slop)) {
                        dragging=true
                        command("stop")
                    }
                    if (dragging) {
                        val safe=usable()
                        params.x=(originX+dx.roundToInt()).coerceIn(safe.left,(safe.right-root.width).coerceAtLeast(safe.left))
                        params.y=(originY+dy.roundToInt()).coerceIn(safe.top,(safe.bottom-root.height).coerceAtLeast(safe.top))
                        layoutPending=true;windows.updateViewLayout(root,params)
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    val moved=dragging;dragging=false
                    if (moved) {
                        val safe=usable()
                        right=params.x+root.width/2>=safe.centerX()
                        vertical=((params.y-safe.top).toFloat()/(safe.height()-root.height).coerceAtLeast(1)).coerceIn(0f,1f)
                        preferences.edit().putBoolean("right",right).putFloat("vertical",vertical).apply()
                        dock()
                    } else if(event.actionMasked==MotionEvent.ACTION_UP) target.performClick()
                    true
                }
                else -> false
            }
        }
    }
    private fun button(label: String, description: String, action: () -> Unit): Button = Button(service).apply {
        text=label;contentDescription=description;isAllCaps=false;textSize=13f
        setTypeface(null,Typeface.BOLD);isSingleLine=true;includeFontPadding=false
        stateListAnimator=null;elevation=0f
        minimumWidth=dp(48);minimumHeight=dp(48)
        setPadding(dp(4),0,dp(4),0)
        setTextColor(ColorStateList(arrayOf(intArrayOf(-android.R.attr.state_enabled),intArrayOf()),
            intArrayOf(Color.rgb(160,136,132),Color.WHITE)))
        background=RippleDrawable(ColorStateList.valueOf(0x28FFFFFF),GradientDrawable().apply {
            setColor(Color.WHITE);cornerRadius=dp(10).toFloat()
        },null)
        backgroundTintList=buttonTint(Color.rgb(52,34,35),Color.rgb(201,74,64))
        setOnClickListener { action() }
    }
    private fun buttonTint(normal: Int, active: Int=normal) = ColorStateList(
        arrayOf(intArrayOf(-android.R.attr.state_enabled),intArrayOf(android.R.attr.state_activated),intArrayOf()),
        intArrayOf(Color.rgb(42,27,28),active,normal)
    )
    private fun command(name: String, values: JSONObject=JSONObject()) {
        try { state=PilotRuntime.command(name,values).getJSONObject("state");update(state) }
        catch(error: Exception) { PilotRuntime.platformError=error.message;title?.text="Open app for details" }
    }
    private fun toggle() {
        if (closed) return
        expanded=!expanded
        preferences.edit().putBoolean("expanded",expanded).apply()
        layoutPending=true
        render()
        params.width=dp(if(expanded)216 else 48)
        windows.updateViewLayout(root,params)
        root.post { dock() }
    }
    private fun openApp() {
        try { service.startActivity(Intent(service,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)) }
        catch(error: Exception) {PilotRuntime.platformError="Cannot open dashboard: ${error.message}"}
    }
    private fun render() {
        root.removeAllViews();bubble=null;identity=null;side=null;title=null;play=null;auto=null;stop=null;record=null;arrowsButton=null
        arrowHeader=null;arrowSummary=null;arrowIndicator=null;arrowBody=null;arrowCountButtons=emptyList()
        arrowStyleButtons=emptyList();arrowColorSwatches=emptyList();arrowThicknessBar=null;arrowThicknessValue=null
        arrowOpacityBar=null;arrowOpacityValue=null;arrowColorValue=null;humanHeader=null;humanSummary=null
        humanIndicator=null;humanBody=null;humanToggle=null;humanDetails=null;humanDelayMinBar=null
        sessionHeader=null;sessionSummary=null;sessionIndicator=null;sessionBody=null
        humanDelayMaxBar=null;humanDelayMinValue=null;humanDelayMaxValue=null;humanPauseBar=null
        humanPauseValue=null;humanVariationBar=null;humanVariationValue=null;humanGuardToggle=null
        humanTimeButtons=emptyList();humanStreakBar=null;humanStreakValue=null
        humanRestGamesBar=null;humanRestGamesValue=null;humanRestSecondsBar=null
        humanRestSecondsValue=null
        (root.background as GradientDrawable).cornerRadius=dp(if(expanded)16 else 24).toFloat()
        if (expanded) renderPanel() else renderBubble()
        update(state)
    }
    private fun renderBubble() {
        root.setPadding(0,0,0,0)
        val control=ImageButton(service).apply {
            minimumWidth=dp(48);minimumHeight=dp(48);setPadding(dp(6),dp(6),dp(6),dp(6))
            scaleType=ImageView.ScaleType.FIT_CENTER;imageTintList=ColorStateList.valueOf(Color.WHITE)
            stateListAnimator=null;elevation=0f
            background=RippleDrawable(ColorStateList.valueOf(0x28FFFFFF),GradientDrawable().apply {
                setColor(Color.WHITE);cornerRadius=dp(24).toFloat()
            },null)
        }
        bubble=control
        draggable(control) {if(state.optBoolean("busy"))command("stop") else toggle()}
        root.addView(control,LinearLayout.LayoutParams(-1,dp(48)))
    }
    private fun renderPanel() {
        root.setPadding(dp(6),dp(2),dp(6),dp(6))
        val largeText=service.resources.configuration.fontScale>1.3f
        root.addView(createHeader(largeText))
        root.addView(View(service).apply {setBackgroundColor(Color.rgb(74,45,47))},
            LinearLayout.LayoutParams(-1,dp(1)).apply {topMargin=dp(2);bottomMargin=dp(4)})
        root.addView(createControls())
    }
    private fun createHeader(largeText: Boolean): LinearLayout {
        val header=LinearLayout(service)
        val metadata=TextView(service).apply {
            textSize=12f;setTextColor(Color.rgb(246,234,231));maxLines=if(largeText)2 else 1;ellipsize=TextUtils.TruncateAt.END
            setTypeface(null,Typeface.BOLD);setPadding(dp(2),0,0,0)
            gravity=Gravity.CENTER_VERTICAL;contentDescription="Drag controls or tap to open HxEgine"
        }
        identity=metadata;draggable(metadata) { openApp() }
        val status=TextView(service).apply {
            textSize=12f;setTextColor(Color.rgb(205,182,178));maxLines=if(largeText)2 else 1;ellipsize=TextUtils.TruncateAt.END
            minHeight=dp(20);setPadding(dp(2),0,dp(2),0)
            contentDescription="Drag controls or tap for status details"
        }
        title=status;draggable(status) { openApp() }
        val information=LinearLayout(service).apply {
            orientation=LinearLayout.VERTICAL;gravity=Gravity.CENTER_VERTICAL;minimumHeight=dp(48)
            addView(metadata,LinearLayout.LayoutParams(-1,-2))
            addView(status,LinearLayout.LayoutParams(-1,-2))
        }
        header.addView(information,LinearLayout.LayoutParams(0,-2,1f))
        // Same row as the text, so the panel does not grow over the board.
        // Fixed size: with large system text, "Auto" would be cut off in the small button.
        side=button("W/B","Your color") {nextColor()}.apply {setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP,12f)}
        header.addView(side,LinearLayout.LayoutParams(dp(44),dp(40)).apply {gravity=Gravity.CENTER_VERTICAL})
        header.addView(button("−","Collapse controls") {toggle()}.apply {
            textSize=22f;setTypeface(null,Typeface.NORMAL);backgroundTintList=ColorStateList.valueOf(Color.TRANSPARENT)
        },LinearLayout.LayoutParams(dp(48),dp(48)))
        return header
    }
    private fun createControls(): LinearLayout {
        val controls=LinearLayout(service).apply {
            isBaselineAligned=false
            orientation=LinearLayout.VERTICAL
        }
        val row=LinearLayout(service).apply {
            isBaselineAligned=false;orientation=LinearLayout.HORIZONTAL
        }
        val second=LinearLayout(service).apply {
            isBaselineAligned=false;orientation=LinearLayout.HORIZONTAL
        }
        play=button("Play","Play next move") {command("play")}.apply {
            backgroundTintList=buttonTint(Color.rgb(201,74,64))
        }
        auto=button("Auto","Toggle automatic moves") {command("set_auto",JSONObject().put("enabled",!state.optBoolean("auto_mode")))}
        stop=button("Stop","Stop HxEgine") {command("stop")}.apply {backgroundTintList=buttonTint(Color.rgb(142,48,42))}
        for((index,control) in listOf(play,auto,stop).withIndex()) {
            val size=LinearLayout.LayoutParams(0,dp(48),1f)
            if(index>0) size.marginStart=dp(4)
            row.addView(control,size)
        }
        arrowsButton=button("Arrows on","Toggle live move arrows") {
            command("set_arrows",JSONObject().put("enabled",!state.optBoolean("show_arrows")))
        }.apply {textSize=12f;setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP,12f)}
        val exit=button("×","Stop sharing and exit HxEgine") {PilotRuntime.exit(service)}.apply {
            textSize=22f;setTypeface(null,Typeface.NORMAL);setTextColor(Color.rgb(255,180,171))
            backgroundTintList=buttonTint(Color.rgb(58,35,36))
        }
        second.addView(arrowsButton,LinearLayout.LayoutParams(0,dp(48),1f))
        second.addView(exit,LinearLayout.LayoutParams(dp(48),dp(48)).apply {marginStart=dp(4)})
        record=button("Record screen","Start or stop screen recording") { toggleRecording() }.apply {
            textSize=12f;setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP,12f)
        }
        controls.addView(row,LinearLayout.LayoutParams(-1,dp(48)))
        controls.addView(second,LinearLayout.LayoutParams(-1,dp(48)).apply {topMargin=dp(4)})
        controls.addView(record,LinearLayout.LayoutParams(-1,dp(48)).apply {topMargin=dp(4)})
        controls.addView(createSettings(),LinearLayout.LayoutParams(-1,-2).apply {topMargin=dp(4)})
        updateSectionVisibility()
        return controls
    }
    private fun toggleRecording() {
        if (PilotRuntime.recordingSaving) return
        if (PilotRuntime.recording) {
            ProjectionService.stopRecording()
            return
        }
        if (!ProjectionService.beginRecording()) {
            Toast.makeText(service,"Start screen sharing before recording",Toast.LENGTH_SHORT).show()
        }
    }
    private fun updateRecording() {
        val recording=PilotRuntime.recording
        val saving=PilotRuntime.recordingSaving
        val elapsed=if(recording) {
            (android.os.SystemClock.elapsedRealtime()-PilotRuntime.recordingStartedAt).coerceAtLeast(0L)
        } else 0L
        val elapsedLabel=formatRecordingElapsed(elapsed)
        record?.apply {
            isEnabled=!saving
            isActivated=recording
            text=when {
                saving->"Saving recording…"
                recording->"Stop recording · $elapsedLabel"
                else->"Record screen"
            }
            backgroundTintList=buttonTint(Color.rgb(52,34,35),Color.rgb(201,74,64))
            contentDescription=when {
                saving->"Saving recording"
                recording->"Stop screen recording, $elapsedLabel elapsed"
                else->"Start screen recording"
            }
        }
        val saved=PilotRuntime.recordingSaved
        if(saved==null) {
            announcedSaved=null
        } else if(saved!=announcedSaved) {
            announcedSaved=saved
            Toast.makeText(service,saved,Toast.LENGTH_SHORT).show()
        }
        val error=PilotRuntime.recordingError
        if(error==null) {
            announcedError=null
        } else if(error!=announcedError) {
            announcedError=error
            Toast.makeText(service,error,Toast.LENGTH_LONG).show()
        }
    }
    private fun compactButton(label: String, description: String, action: () -> Unit): Button =
        button(label, description, action).apply {
            textSize=11f
            minimumWidth=dp(32);minimumHeight=dp(34)
            setPadding(dp(2),0,dp(2),0)
        }
    private fun settingRow(label: String): Pair<LinearLayout, TextView> {
        val name=TextView(service).apply {
            text=label;textSize=12f;setTextColor(Color.rgb(205,182,178))
        }
        val value=TextView(service).apply {
            textSize=11.5f;setTextColor(Color.rgb(160,136,132));gravity=Gravity.END
        }
        val row=LinearLayout(service).apply {
            orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;minimumHeight=dp(22)
            addView(name,LinearLayout.LayoutParams(0,-2,1f))
            addView(value,LinearLayout.LayoutParams(-2,-2))
        }
        return row to value
    }
    private fun slider(maxValue: Int, description: String, action: (Int) -> Unit): SeekBar =
        SeekBar(service).apply {
            max=maxValue
            progressTintList=ColorStateList.valueOf(Color.rgb(201,74,64))
            thumbTintList=ColorStateList.valueOf(Color.rgb(246,234,231))
            progressBackgroundTintList=ColorStateList.valueOf(Color.rgb(74,45,47))
            minimumHeight=dp(28)
            setPadding(0,0,0,0)
            contentDescription=description
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                    if (fromUser) action(progress)
                }
                override fun onStartTrackingTouch(seekBar: SeekBar?) {}
                override fun onStopTrackingTouch(seekBar: SeekBar?) {}
            })
        }
    private fun sectionHeader(title: String, onTap: () -> Unit): Triple<LinearLayout, TextView, TextView> {
        val label=TextView(service).apply {
            text=title;textSize=12.5f;setTypeface(null,Typeface.BOLD);setTextColor(Color.rgb(246,234,231))
        }
        val summary=TextView(service).apply {
            textSize=10.5f;setTextColor(Color.rgb(160,136,132));maxLines=1;ellipsize=TextUtils.TruncateAt.END
        }
        val text=LinearLayout(service).apply {
            orientation=LinearLayout.VERTICAL
            addView(label)
            addView(summary)
        }
        val indicator=TextView(service).apply {
            textSize=14f;setTextColor(Color.rgb(205,182,178));setPadding(dp(6),0,dp(2),0)
        }
        val row=LinearLayout(service).apply {
            orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;minimumHeight=dp(44)
            setPadding(dp(4),0,dp(2),0)
            setBackground(RippleDrawable(ColorStateList.valueOf(0x28FFFFFF),GradientDrawable().apply {
                setColor(Color.rgb(33,22,23));cornerRadius=dp(8).toFloat()
            },null))
            addView(text,LinearLayout.LayoutParams(0,-2,1f))
            addView(indicator)
            setOnClickListener { onTap() }
        }
        return Triple(row,summary,indicator)
    }
    private fun createSettings(): LinearLayout {
        val settings=LinearLayout(service).apply { orientation=LinearLayout.VERTICAL }
        settings.addView(View(service).apply { setBackgroundColor(Color.rgb(74,45,47)) },
            LinearLayout.LayoutParams(-1,dp(1)).apply { topMargin=dp(2);bottomMargin=dp(2) })
        val (arrowRow,arrowSummaryView,arrowIndicatorView)=sectionHeader("Arrow style") { toggleSection(true) }
        arrowHeader=arrowRow;arrowSummary=arrowSummaryView;arrowIndicator=arrowIndicatorView
        settings.addView(arrowRow,LinearLayout.LayoutParams(-1,dp(44)))
        settings.addView(createArrowSettings(),LinearLayout.LayoutParams(-1,-2))

        val (humanRow,humanSummaryView,humanIndicatorView)=sectionHeader("Human-like play") { toggleSection(false) }
        humanHeader=humanRow;humanSummary=humanSummaryView;humanIndicator=humanIndicatorView
        settings.addView(humanRow,LinearLayout.LayoutParams(-1,dp(44)))
        settings.addView(createHumanSettings(),LinearLayout.LayoutParams(-1,-2))
        return settings
    }
    private fun createArrowSettings(): LinearLayout {
        val body=LinearLayout(service).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(2),0,dp(2),dp(6))
        }
        arrowBody=body
        val counts=LinearLayout(service).apply {
            orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;minimumHeight=dp(36)
        }
        counts.addView(TextView(service).apply {
            text="Candidates";textSize=12f;setTextColor(Color.rgb(205,182,178))
        },LinearLayout.LayoutParams(0,-2,1f))
        val countButtons=ArrayList<Pair<Int,Button>>(3)
        for(count in 1..3) {
            val control=compactButton("$count","Show $count candidate ${if(count==1) "arrow" else "arrows"}") {
                command("configure",JSONObject().put("arrow_count",count))
            }
            counts.addView(control,LinearLayout.LayoutParams(dp(34),dp(34)).apply { marginStart=dp(4) })
            countButtons.add(count to control)
        }
        arrowCountButtons=countButtons
        body.addView(counts,LinearLayout.LayoutParams(-1,dp(36)))

        body.addView(settingRow("Line style").first,LinearLayout.LayoutParams(-1,-2).apply { topMargin=dp(2) })
        val styles=LinearLayout(service).apply {
            orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL
        }
        val styleButtons=ArrayList<Pair<String,Button>>(3)
        val styleOptions=listOf("solid" to "Solid","dashed" to "Dashed","outline" to "Outline")
        for((index,option) in styleOptions.withIndex()) {
            val (value,label)=option
            val control=compactButton(label,"$label arrow lines") {
                command("configure",JSONObject().put("arrow_style",value))
            }
            styles.addView(control,LinearLayout.LayoutParams(0,dp(34),1f).apply {
                if(index>0) marginStart=dp(4)
            })
            styleButtons.add(value to control)
        }
        arrowStyleButtons=styleButtons
        body.addView(styles,LinearLayout.LayoutParams(-1,dp(36)))

        val (thicknessRow,thicknessValue)=settingRow("Thickness")
        arrowThicknessValue=thicknessValue
        body.addView(thicknessRow,LinearLayout.LayoutParams(-1,-2).apply { topMargin=dp(4) })
        val thicknessRowWidget=slider(14,"Arrow thickness") { progress ->
            command("configure",JSONObject().put("arrow_thickness",arrowThicknessAt(progress)))
        }
        arrowThicknessBar=thicknessRowWidget
        body.addView(thicknessRowWidget,LinearLayout.LayoutParams(-1,dp(32)))

        val (opacityRow,opacityValue)=settingRow("Opacity")
        arrowOpacityValue=opacityValue
        body.addView(opacityRow,LinearLayout.LayoutParams(-1,-2))
        val opacityRowWidget=slider(8,"Arrow opacity") { progress ->
            command("configure",JSONObject().put("arrow_opacity",arrowOpacityAt(progress)))
        }
        arrowOpacityBar=opacityRowWidget
        body.addView(opacityRowWidget,LinearLayout.LayoutParams(-1,dp(32)))

        val (colorRow,colorValue)=settingRow("Color")
        arrowColorValue=colorValue
        body.addView(colorRow,LinearLayout.LayoutParams(-1,-2).apply { topMargin=dp(2) })
        val swatches=LinearLayout(service).apply {
            orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL
        }
        val colorSwatches=ArrayList<ColorSwatch>(arrowPresets.size)
        for((hex,name,color) in arrowPresets) {
            val dot=View(service).apply {
                isClickable=true;isFocusable=true
                setOnClickListener {
                    command("configure",JSONObject().put("arrow_color",hex))
                }
            }
            swatches.addView(dot,LinearLayout.LayoutParams(0,dp(26),1f).apply {
                marginStart=dp(3);marginEnd=dp(3)
            })
            colorSwatches.add(ColorSwatch(hex,name,color,dot))
        }
        arrowColorSwatches=colorSwatches
        body.addView(swatches,LinearLayout.LayoutParams(-1,dp(30)))
        return body
    }
    private fun createHumanSettings(): LinearLayout {
        val body=LinearLayout(service).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(2),0,dp(2),dp(6))
        }
        humanBody=body
        val toggle=compactButton("Human-like timing","Toggle human-like play") {
            command("configure",JSONObject().put("humanize",!state.optBoolean("humanize")))
            layoutPending=true
            root.post { dock() }
        }.apply {
            textSize=12f
            minimumHeight=dp(40)
        }
        humanToggle=toggle
        body.addView(toggle,LinearLayout.LayoutParams(-1,dp(40)))
        val (sessionRow,sessionSummaryView,sessionIndicatorView)=sectionHeader("Session realism") {
            sessionSectionExpanded=!sessionSectionExpanded
            preferences.edit().putBoolean("session_section",sessionSectionExpanded).apply()
            sessionBody?.visibility=if(sessionSectionExpanded) View.VISIBLE else View.GONE
            sessionIndicator?.text=if(sessionSectionExpanded) "▾" else "▸"
            layoutPending=true
            windows.updateViewLayout(root,params)
            root.post { dock() }
        }
        sessionHeader=sessionRow;sessionSummary=sessionSummaryView;sessionIndicator=sessionIndicatorView
        body.addView(sessionRow,LinearLayout.LayoutParams(-1,dp(40)))
        val session=LinearLayout(service).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(0,0,0,dp(4))
        }
        sessionBody=session
        body.addView(session,LinearLayout.LayoutParams(-1,-2))

        val details=LinearLayout(service).apply { orientation=LinearLayout.VERTICAL }
        humanDetails=details

        val guard=compactButton("Elo guard: On","Toggle performance guard") {
            command("configure",JSONObject().put("elo_guard",!state.optBoolean("elo_guard",true)))
            layoutPending=true
            root.post { dock() }
        }.apply {
            textSize=12f
            minimumHeight=dp(36)
        }
        humanGuardToggle=guard
        session.addView(guard,LinearLayout.LayoutParams(-1,dp(36)).apply { topMargin=dp(4) })

        val timeRow=LinearLayout(service).apply { orientation=LinearLayout.HORIZONTAL }
        val timeButtons=ArrayList<Pair<String,Button>>()
        for((index,option) in listOf("bullet","blitz","rapid","classical").withIndex()) {
            val control=compactButton(timeControlShort(option),"Time control ${timeControlLabel(option)}") {
                command("configure",JSONObject().put("time_control",option))
            }.apply {
                textSize=10.5f
                minimumHeight=dp(32)
                setPadding(0,0,0,0)
            }
            timeButtons.add(option to control)
            val params=LinearLayout.LayoutParams(0,dp(32),1f)
            if(index>0) params.marginStart=dp(3)
            timeRow.addView(control,params)
        }
        humanTimeButtons=timeButtons
        session.addView(timeRow,LinearLayout.LayoutParams(-1,dp(32)).apply { topMargin=dp(4) })

        val (streakRow,streakValue)=settingRow("Strong-move streak guard")
        humanStreakValue=streakValue
        session.addView(streakRow,LinearLayout.LayoutParams(-1,-2).apply { topMargin=dp(4) })
        val streakBar=slider(20,"Streak guard moves") { progress ->
            command("configure",JSONObject().put("streak_guard",streakGuardAt(progress)))
        }
        humanStreakBar=streakBar
        session.addView(streakBar,LinearLayout.LayoutParams(-1,dp(30)))

        val (restGamesRow,restGamesValue)=settingRow("Take a break after games")
        humanRestGamesValue=restGamesValue
        session.addView(restGamesRow,LinearLayout.LayoutParams(-1,-2))
        val restGamesBar=slider(50,"Break after games") { progress ->
            command("configure",JSONObject().put("rest_after_games",restGamesAt(progress)))
        }
        humanRestGamesBar=restGamesBar
        session.addView(restGamesBar,LinearLayout.LayoutParams(-1,dp(30)))

        val (restSecondsRow,restSecondsValue)=settingRow("Break length")
        humanRestSecondsValue=restSecondsValue
        session.addView(restSecondsRow,LinearLayout.LayoutParams(-1,-2))
        val restSecondsBar=slider(24,"Break length seconds") { progress ->
            command("configure",JSONObject().put("rest_seconds",restSecondsAt(progress)))
        }
        humanRestSecondsBar=restSecondsBar
        session.addView(restSecondsBar,LinearLayout.LayoutParams(-1,dp(30)))

        val (minDelayRow,minDelayValue)=settingRow("Min delay")
        humanDelayMinValue=minDelayValue
        details.addView(minDelayRow,LinearLayout.LayoutParams(-1,-2).apply { topMargin=dp(4) })
        val minDelayBar=slider(150,"Minimum think delay") { progress ->
            val lower=humanDelayAt(progress)
            val upper=state.optDouble("human_delay_max",3.0).let { if (it.isFinite()) it else 3.0 }
            val (min,max)=humanDelayPair(true,lower,upper)
            command("configure",JSONObject().put("human_delay_min",min).put("human_delay_max",max))
        }
        humanDelayMinBar=minDelayBar
        details.addView(minDelayBar,LinearLayout.LayoutParams(-1,dp(32)))

        val (maxDelayRow,maxDelayValue)=settingRow("Max delay")
        humanDelayMaxValue=maxDelayValue
        details.addView(maxDelayRow,LinearLayout.LayoutParams(-1,-2))
        val maxDelayBar=slider(150,"Maximum think delay") { progress ->
            val upper=humanDelayAt(progress)
            val lower=state.optDouble("human_delay_min",0.8).let { if (it.isFinite()) it else 0.8 }
            val (min,max)=humanDelayPair(false,upper,lower)
            command("configure",JSONObject().put("human_delay_min",min).put("human_delay_max",max))
        }
        humanDelayMaxBar=maxDelayBar
        details.addView(maxDelayBar,LinearLayout.LayoutParams(-1,dp(32)))

        val (pauseRow,pauseValue)=settingRow("Occasional pause chance")
        humanPauseValue=pauseValue
        details.addView(pauseRow,LinearLayout.LayoutParams(-1,-2).apply { topMargin=dp(4) })
        val pauseBar=slider(20,"Pause chance") { progress ->
            command("configure",JSONObject().put("human_pause_chance",humanFractionAt(progress)))
        }
        humanPauseBar=pauseBar
        details.addView(pauseBar,LinearLayout.LayoutParams(-1,dp(32)))

        val (variationRow,variationValue)=settingRow("Pointer and touch variation")
        humanVariationValue=variationValue
        details.addView(variationRow,LinearLayout.LayoutParams(-1,-2))
        val variationBar=slider(20,"Movement variation") { progress ->
            command("configure",JSONObject().put("human_variation",humanFractionAt(progress)))
        }
        humanVariationBar=variationBar
        details.addView(variationBar,LinearLayout.LayoutParams(-1,dp(32)))
        body.addView(details,LinearLayout.LayoutParams(-1,-2))
        return body
    }
    private fun toggleSection(arrow: Boolean) {
        if(arrow) {
            arrowSectionExpanded=!arrowSectionExpanded
            if(arrowSectionExpanded) humanSectionExpanded=false
        } else {
            humanSectionExpanded=!humanSectionExpanded
            if(humanSectionExpanded) arrowSectionExpanded=false
        }
        preferences.edit()
            .putBoolean("arrow_section",arrowSectionExpanded)
            .putBoolean("human_section",humanSectionExpanded).apply()
        updateSectionVisibility()
        layoutPending=true
        windows.updateViewLayout(root,params)
        root.post { dock() }
    }
    private fun updateSectionVisibility() {
        arrowBody?.visibility=if(arrowSectionExpanded) View.VISIBLE else View.GONE
        humanBody?.visibility=if(humanSectionExpanded) View.VISIBLE else View.GONE
        arrowIndicator?.text=if(arrowSectionExpanded) "▾" else "▸"
        humanIndicator?.text=if(humanSectionExpanded) "▾" else "▸"
        arrowHeader?.contentDescription="Arrow style settings, ${if(arrowSectionExpanded) "expanded" else "collapsed"}"
        humanHeader?.contentDescription="Human-like play settings, ${if(humanSectionExpanded) "expanded" else "collapsed"}"
    }
    fun update(snapshot: JSONObject) {
        if (closed) return
        state=snapshot
        syncBoard()
        arrows.update(snapshot)
        val busy=state.optBoolean("busy")
        updateBubble(busy)
        identity?.text=if(state.optString("engine")=="maia")"Maia ${state.optInt("rating",1500)}" else "Depth ${state.optInt("depth",10)}"
        updateSide(busy)
        title?.text=statusText(busy)
        title?.setTextColor(if(!state.isNull("error"))Color.rgb(255,180,171) else Color.rgb(205,182,178))
        updateControls(busy)
        updateRecording()
        updateOverlaySettings()
    }
    private fun hasColor() = state.optString("color") in listOf("w","b") || state.optBoolean("auto_color")
    /** Auto (found from the board), then White, then Black. */
    private fun nextColor() {
        val next=when {
            state.optBoolean("auto_color") -> "w"
            state.optString("color")=="w" -> "b"
            else -> "auto"
        }
        command("configure",JSONObject().put("color",next))
    }
    private fun updateSide(busy: Boolean) {
        val color=state.optString("color").takeIf {it in listOf("w","b")}
        val automatic=state.optBoolean("auto_color")
        side?.apply {
            text=when(color){"w"->"W";"b"->"B";else->if(automatic)"Auto" else "W/B"}
            // White and Black look like the pieces; Auto uses the primary accent.
            val (fill,ink)=when(color){"w"->Color.rgb(236,236,228) to Color.rgb(30,30,30);"b"->Color.rgb(20,20,20) to Color.WHITE;else->Color.rgb(201,74,64) to Color.WHITE}
            backgroundTintList=buttonTint(fill)
            setTextColor(ColorStateList(arrayOf(intArrayOf(-android.R.attr.state_enabled),intArrayOf()),intArrayOf(Color.rgb(160,136,132),ink)))
            // Changing sides mid-move would stop it, so only between moves.
            isEnabled=!busy && !state.optBoolean("auto_mode")
            val name=when(color){"w"->"White";"b"->"Black";else->"not chosen"}
            contentDescription="Your color: $name${if(automatic)", found from the board" else ""}. Tap to change"
        }
    }
    private fun updateBubble(busy: Boolean) {
        bubble?.apply {
            setImageDrawable(if(busy)stopIcon else bubbleLogo)
            contentDescription=if(busy)"Stop HxEgine" else "Expand HxEgine controls"
            backgroundTintList=buttonTint(if(busy)Color.rgb(142,48,42) else Color.rgb(201,74,64))
        }
    }
    private fun statusText(busy: Boolean) = when {
        state.optString("game_result")=="checkmate"->"Checkmate!"
        state.optString("game_result")=="stalemate"->"Draw · stalemate"
        !state.isNull("game_result")->"Game over"
        state.optString("status")=="Stopping..."->"Stopping…"
        state.optString("operation")=="auto"->if(state.optString("status").startsWith("Waiting"))"Waiting" else "Auto running"
        busy->"Working"
        state.optString("error").contains("Move floating controls outside the chessboard")->"Move controls away"
        !state.isNull("error")->"Open app for details"
        !hasColor()->"Pick a color"
        !state.optBoolean("automation_ready")->"Restart screen sharing"
        state.optString("status")=="Stopped"->"Stopped"
        state.optString("status").startsWith("Your opponent hasn't moved")->"Opponent to move"
        else->"Ready"
    }
    private fun updateControls(busy: Boolean) {
        val ready=!busy && state.isNull("game_result") && state.optBoolean("engine_ready") && state.optBoolean("automation_ready") && hasColor()
        play?.isEnabled=ready && !state.optBoolean("auto_mode")
        auto?.isEnabled=state.optBoolean("auto_mode") || ready && state.optBoolean("auto_available")
        auto?.isActivated=state.optBoolean("auto_mode")
        auto?.isSelected=state.optBoolean("auto_mode")
        auto?.contentDescription=if(state.optBoolean("auto_mode"))"Turn automatic moves off" else "Turn automatic moves on"
        stop?.isEnabled=busy || state.optBoolean("auto_mode")
        val arrowsOn=state.optBoolean("show_arrows")
        arrowsButton?.apply {
            text=if(arrowsOn)"Arrows on" else "Arrows off"
            isActivated=arrowsOn
            isEnabled=state.optBoolean("capture_ready") || arrowsOn
            contentDescription=if(arrowsOn)"Turn live move arrows off" else "Turn live move arrows on"
        }
    }
    private fun colorDot(color: Int, selected: Boolean) = GradientDrawable().apply {
        shape=GradientDrawable.OVAL
        setColor(color)
        setStroke(dp(if(selected) 2 else 1),if(selected) Color.rgb(246,234,231) else Color.rgb(74,45,47))
    }
    private fun updateOverlaySettings() {
        if(!expanded) return
        val arrowCount=state.optInt("arrow_count",3).coerceIn(1,3)
        val arrowStyle=arrowStyleOrSolid(state.optString("arrow_style","solid"))
        val thickness=arrowThickness(state.optDouble("arrow_thickness",1.0))
        val opacity=arrowOpacity(state.optDouble("arrow_opacity",0.8))
        val color=state.optString("arrow_color","#c94a40").trim().lowercase().let {
            if(it.startsWith("#")) it else "#$it"
        }
        val preset=arrowPresets.firstOrNull { it.first==color }
        val colorName=preset?.second ?: color
        val styleName=when(arrowStyle) {"dashed"->"Dashed";"outline"->"Outline";else->"Solid"}
        arrowSummary?.text="$arrowCount× $styleName · ${(opacity*100).roundToInt()}% · $colorName"
        arrowHeader?.contentDescription="Arrow style settings, ${if(arrowSectionExpanded) "expanded" else "collapsed"}. $arrowCount ${if(arrowCount==1) "arrow" else "arrows"}, $styleName, ${(opacity*100).roundToInt()} percent opacity, $colorName"
        arrowCountButtons.forEach { (count,control) ->
            control.isActivated=count==arrowCount
            control.contentDescription="Show $count candidate ${if(count==1) "arrow" else "arrows"}${if(count==arrowCount) ", selected" else ""}"
        }
        arrowStyleButtons.forEach { (value,control) ->
            control.isActivated=value==arrowStyle
            val name=value.replaceFirstChar { it.uppercase() }
            control.contentDescription="$name arrow lines${if(value==arrowStyle) ", selected" else ""}"
        }
        arrowThicknessValue?.text="${fixed1(thickness.toDouble())}×"
        arrowThicknessBar?.let {
            val progress=arrowThicknessProgress(thickness.toDouble())
            if(it.progress!=progress) it.progress=progress
            it.contentDescription="Arrow thickness ${fixed1(thickness.toDouble())} times"
        }
        arrowOpacityValue?.text="${(opacity*100).roundToInt()}%"
        arrowOpacityBar?.let {
            val progress=arrowOpacityProgress(opacity.toDouble())
            if(it.progress!=progress) it.progress=progress
            it.contentDescription="Arrow opacity ${(opacity*100).roundToInt()} percent"
        }
        arrowColorValue?.text=colorName
        arrowColorSwatches.forEach { swatch ->
            val selected=swatch.hex==color
            swatch.view.background=colorDot(swatch.color,selected)
            swatch.view.isSelected=selected
            swatch.view.contentDescription="Arrow color ${swatch.name}${if(selected) ", selected" else ""}"
        }

        val humanize=state.optBoolean("humanize")
        val delayMin=state.optDouble("human_delay_min",0.8).let { if(it.isFinite()) it else 0.8 }
        val delayMax=state.optDouble("human_delay_max",3.0).let { if(it.isFinite()) it else 3.0 }
        val pause=state.optDouble("human_pause_chance",0.2).let { if(it.isFinite()) it else 0.2 }
        val variation=state.optDouble("human_variation",0.5).let { if(it.isFinite()) it else 0.5 }
        val guard=state.optBoolean("elo_guard",true)
        val timeControl=timeControlLabel(state.optString("time_control","blitz"))
        val streakGuard=state.optInt("streak_guard",6).coerceIn(0,20)
        val restGames=state.optInt("rest_after_games",0).coerceIn(0,50)
        val restSeconds=state.optDouble("rest_seconds",30.0).let { if(it.isFinite()) it.coerceIn(0.0,120.0) else 30.0 }
        humanSummary?.text=if(humanize) {
            "${fixed1(delayMin)}–${fixed1(delayMax)} s · ${(pause*100).roundToInt()}% pause · ${(variation*100).roundToInt()}% variation"
        } else "Off"
        humanHeader?.contentDescription="Human-like play settings, ${if(humanSectionExpanded) "expanded" else "collapsed"}. ${if(humanize) "On" else "Off"}"
        humanToggle?.apply {
            text=if(humanize) "Human-like timing: On" else "Human-like timing: Off"
            isActivated=humanize
            contentDescription=if(humanize) "Turn human-like timing off" else "Turn human-like timing on"
        }
        humanGuardToggle?.apply {
            text=if(guard) "Elo guard: On" else "Elo guard: Off"
            isActivated=guard
            contentDescription=if(guard) "Turn performance guard off" else "Turn performance guard on"
        }
        humanTimeButtons.forEach { (value,control) ->
            val selected=value==state.optString("time_control","blitz")
            control.isActivated=selected
            control.isSelected=selected
            control.contentDescription="${timeControlLabel(value)} time control${if(selected) ", selected" else ""}"
        }
        humanStreakValue?.text=if(streakGuard==0) "Off" else "$streakGuard moves"
        humanStreakBar?.let {
            val progress=streakGuard.coerceIn(0,20)
            if(it.progress!=progress) it.progress=progress
            it.contentDescription="Strong-move streak guard ${if(streakGuard==0) "off" else "$streakGuard moves"}"
        }
        humanRestGamesValue?.text=if(restGames==0) "Off" else "$restGames games"
        humanRestGamesBar?.let {
            val progress=restGames.coerceIn(0,50)
            if(it.progress!=progress) it.progress=progress
            it.contentDescription="Take a break after ${if(restGames==0) "never" else "$restGames games"}"
        }
        humanRestSecondsValue?.text="${restSeconds.toInt()} s"
        humanRestSecondsBar?.let {
            val progress=restSecondsProgress(restSeconds)
            if(it.progress!=progress) it.progress=progress
            it.contentDescription="Break length ${restSeconds.toInt()} seconds"
        }
        val sessionText=buildString {
            append(timeControl)
            append(" · guard ");append(if(guard) "on" else "off")
            append(" · streak ");append(if(streakGuard==0) "off" else streakGuard.toString())
            append(" · rest ");append(if(restGames==0) "off" else "${restGames}g/${restSeconds.toInt()}s")
        }
        sessionSummary?.text=sessionText
        sessionHeader?.contentDescription="Session realism settings, ${if(sessionSectionExpanded) "expanded" else "collapsed"}. $sessionText"
        sessionIndicator?.text=if(sessionSectionExpanded) "▾" else "▸"
        sessionBody?.let {
            val visibility=if(sessionSectionExpanded) View.VISIBLE else View.GONE
            if(it.visibility!=visibility) {
                it.visibility=visibility
                root.requestLayout()
            }
        }
        val showDetails=humanize
        humanDetails?.let {
            val visibility=if(showDetails) View.VISIBLE else View.GONE
            if(it.visibility!=visibility) {
                it.visibility=visibility
                root.requestLayout()
            }
        }
        humanDelayMinValue?.text="${fixed1(delayMin)} s"
        humanDelayMinBar?.let {
            val progress=humanDelayProgress(delayMin)
            if(it.progress!=progress) it.progress=progress
            it.contentDescription="Minimum think delay ${fixed1(delayMin)} seconds"
        }
        humanDelayMaxValue?.text="${fixed1(delayMax)} s"
        humanDelayMaxBar?.let {
            val progress=humanDelayProgress(delayMax)
            if(it.progress!=progress) it.progress=progress
            it.contentDescription="Maximum think delay ${fixed1(delayMax)} seconds"
        }
        humanPauseValue?.text="${(pause*100).roundToInt()}%"
        humanPauseBar?.let {
            val progress=humanFractionProgress(pause)
            if(it.progress!=progress) it.progress=progress
            it.contentDescription="Occasional pause chance ${(pause*100).roundToInt()} percent"
        }
        humanVariationValue?.text="${(variation*100).roundToInt()}%"
        humanVariationBar?.let {
            val progress=humanFractionProgress(variation)
            if(it.progress!=progress) it.progress=progress
            it.contentDescription="Pointer and touch variation ${(variation*100).roundToInt()} percent"
        }
    }
    fun close() {
        if (closed) return
        closed=true
        arrows.close()
        windows.removeViewImmediate(root)
        if(epoch!=0L && epoch==PilotRuntime.captureEpoch) PlatformBridge.overlay(epoch,0,0,0,0,false)
        epoch=0
    }
}
