package io.github.otakuweber.hxegine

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
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.roundToInt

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
    private var identity: TextView? = null
    private var side: Button? = null
    private var title: TextView? = null
    private var play: Button? = null
    private var auto: Button? = null
    private var stop: Button? = null
    private var arrowsButton: Button? = null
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
        root.removeAllViews();bubble=null;identity=null;side=null;title=null;play=null;auto=null;stop=null;arrowsButton=null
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
        controls.addView(row,LinearLayout.LayoutParams(-1,dp(48)))
        controls.addView(second,LinearLayout.LayoutParams(-1,dp(48)).apply {topMargin=dp(4)})
        return controls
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
    fun close() {
        if (closed) return
        closed=true
        arrows.close()
        windows.removeViewImmediate(root)
        if(epoch!=0L && epoch==PilotRuntime.captureEpoch) PlatformBridge.overlay(epoch,0,0,0,0,false)
        epoch=0
    }
}
