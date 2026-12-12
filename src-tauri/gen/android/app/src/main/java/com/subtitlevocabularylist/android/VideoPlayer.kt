package com.subtitlevocabularylist.android

import android.app.Activity
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.view.SurfaceView
import android.view.PixelCopy
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.content.pm.ActivityInfo
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.view.Gravity
import android.graphics.Color
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.*
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executor

@InvokeArg
class VideoArgs {
    var uri: String = ""
    var sessionId: String = ""
    var action: String = ""
    var text: String = ""
    var value: Double = 0.0
    var positionMs: Long = 0
    var revision: Long = 0
    var speed: Float = 1f
    var volume: Float = 1f
    var x: Double = 0.0
    var y: Double = 0.0
    var width: Double = 0.0
    var height: Double = 0.0
    var ratio: Double = 1.0
    var kind: String = ""
    var title: String = ""
    var subtitleUri: String = ""
    var mime: String = ""
    var language: String = ""
    var audioKey: String = ""
    var subtitleKey: String = ""
    var select: Boolean = true
    var renderSubtitlePath: String = ""
    var originalSubtitleKey: String = ""
    var subtitleDelayMs: Long = 0
    var advanced: JSObject? = null
}

/** Rendering and track selection only. Learning state is owned by Rust. */
class VideoPlayer(private val activity: Activity) {
    private var player: ExoPlayer? = null
    private var view: PlayerView? = null
    private var sessionId = ""
    private var uri = ""
    private var error: String? = null
    private var audioKey = ""
    private var subtitleKey = ""
    private var originalSubtitleKey = ""
    private var subtitleDelayMs = 0L
    private var selectionApplied = false
    private var fullscreen = false
    private var lastViewport: VideoArgs? = null
    private var revision = 0L
        set(value) {
            field = value
            secondary?.visibility = View.GONE
            pauseActions?.visibility = View.GONE
        }
    private var mediaRevision = 0L
    private var dual = false
    private var font = 22f
    private var background = true
    private var loopA:Long?=null
    private var loopB:Long?=null
    private var secondary: TextView? = null
    private var pauseActions: LinearLayout? = null
    private var replayMs = 0L
    private val loopHandler = Handler(Looper.getMainLooper())
    private val loopTick = object : Runnable {
        override fun run() {
            val p = player ?: return
            val start = loopA ?: return
            val end = loopB ?: return
            if (!p.isPlaying) return
            if (p.currentPosition >= end) p.seekTo(start)
            scheduleLoop()
        }
    }
    private fun scheduleLoop() {
        loopHandler.removeCallbacks(loopTick)
        if (player?.isPlaying == true && loopA != null && loopB != null) {
            loopHandler.postDelayed(loopTick, 40)
        }
    }
    private var userPaused = false
    private var pendingPause = ""
    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() { setFullscreen(false) }
    }
    init { (activity as AppCompatActivity).onBackPressedDispatcher.addCallback(activity as AppCompatActivity, back) }

    fun open(invoke: Invoke, foreground: Boolean) {
        val args = invoke.parseArgs(VideoArgs::class.java)
        require(Uri.parse(args.uri).scheme == "content")
        destroy(keepFullscreen = fullscreen)
        uri = args.uri; sessionId = args.sessionId; error = null
        revision++; mediaRevision++; userPaused = false; pendingPause = "";originalSubtitleKey="";subtitleDelayMs=0
        val prefs=args.advanced
        dual=prefs?.optBoolean("dual",false) ?: false;font=(prefs?.optDouble("font",22.0) ?: 22.0).toFloat();background=prefs?.optBoolean("background",true) ?: true
        loopA=prefs?.let{if(it.isNull("loopA"))null else it.optLong("loopA")};loopB=prefs?.let{if(it.isNull("loopB"))null else it.optLong("loopB")}
        audioKey = args.audioKey; subtitleKey = args.subtitleKey; selectionApplied = false
        player = ExoPlayer.Builder(activity).build().apply {
            setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            setHandleAudioBecomingNoisy(true)
            trackSelectionParameters = trackSelectionParameters.buildUpon().setPreferredAudioLanguage("en").setPreferredTextLanguage("en").build()
            addListener(object : Player.Listener {
                override fun onPlayerError(failure: PlaybackException) { if (sessionId == args.sessionId) error = "视频无法播放：${failure.errorCodeName}。请检查文件授权和编码。" }
                override fun onPlaybackSuppressionReasonChanged(reason: Int) { if (reason != Player.PLAYBACK_SUPPRESSION_REASON_NONE) pause() }
                override fun onIsPlayingChanged(isPlaying: Boolean) { scheduleLoop() }
                override fun onPlaybackStateChanged(playbackState: Int) {
                    if (playbackState == Player.STATE_ENDED && fullscreen) {
                        view?.postDelayed({
                            if (fullscreen && sessionId == args.sessionId && player?.playbackState == Player.STATE_ENDED) {
                                android.widget.Toast.makeText(activity, "本集已播放完成", android.widget.Toast.LENGTH_SHORT).show()
                            }
                        }, 1000)
                    }
                }
                override fun onPlayWhenReadyChanged(ready: Boolean, reason: Int) {
                    if (sessionId != args.sessionId) return
                    revision++
                    userPaused = !ready && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST && pendingPause != "internal"
                    pendingPause = ""
                }
                override fun onPositionDiscontinuity(old: Player.PositionInfo, new: Player.PositionInfo, reason: Int) { revision++; mediaRevision++ }
                override fun onTracksChanged(tracks: Tracks) {
                    revision++
                    mediaRevision++
                    if (!selectionApplied && tracks.groups.isNotEmpty()) {
                        selectionApplied = true
                        val audioApplied = audioKey.isEmpty() || select(C.TRACK_TYPE_AUDIO, audioKey)
                        val subtitleApplied = subtitleKey.isEmpty() || select(C.TRACK_TYPE_TEXT, subtitleKey)
                        // A rebuilt item can report its old tracks before the sidecar is ready.
                        // Retry on the next track event until the requested tracks exist.
                        selectionApplied = audioApplied && subtitleApplied
                    }
                }
            })
            setMediaItem(MediaItem.fromUri(uri), args.positionMs)
            setPlaybackSpeed(args.speed.coerceIn(0.25f, 3f))
            volume = args.volume.coerceIn(0f,1f)
            prepare()
            if (foreground) play()
        }
        view = PlayerView(activity).apply {
            setBackgroundColor(android.graphics.Color.BLACK)
            player = this@VideoPlayer.player; setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
            setFullscreenButtonClickListener { setFullscreen(it) }
        }
        val content = activity.findViewById<ViewGroup>(android.R.id.content)
        content.addView(view, FrameLayout.LayoutParams(1, 1))
        val captions = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        secondary = TextView(activity).apply {
            setTextColor(Color.WHITE)
            setShadowLayer(4f, 0f, 2f, Color.BLACK)
            gravity = Gravity.CENTER
            setPadding(dp(10), dp(3), dp(10), dp(3))
            maxLines = 3
            ellipsize = android.text.TextUtils.TruncateAt.END
            visibility = View.GONE
            captions.addView(this)
        }
        pauseActions = LinearLayout(activity).apply {
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(0xdf17181d.toInt())
                cornerRadius = dp(12).toFloat()
            }
            visibility = View.GONE
            addView(action("重播本句") {
                player?.seekTo(replayMs)
                player?.play()
            })
            addView(action("学习本句") { setFullscreen(false) })
            captions.addView(this)
        }
        view?.addView(captions, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ).apply { topMargin = dp(8) })
        style()
        if (fullscreen) setFullscreen(true)
        invoke.resolve(snapshot())
    }

    private fun dp(value: Int) = (value * activity.resources.displayMetrics.density).toInt()
    private fun action(label: String, click: () -> Unit) = TextView(activity).apply {
        text = label
        textSize = 15f
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER
        minHeight = dp(48)
        setPadding(dp(16), 0, dp(16), 0)
        isFocusable = true
        setOnClickListener { click() }
    }

    fun caption(invoke: Invoke) {
        val args = invoke.parseArgs(VideoArgs::class.java)
        if (args.sessionId == sessionId && args.revision == revision) {
            val pausedCue = fullscreen && player?.playWhenReady == false && args.positionMs >= 0
            replayMs = args.positionMs
            pauseActions?.visibility = if (pausedCue) View.VISIBLE else View.GONE
            secondary?.apply {
                if (text.toString() != args.text) text = args.text
                visibility = if ((dual || pausedCue) && args.text.isNotBlank()) View.VISIBLE else View.GONE
            }
        }
        invoke.resolve()
    }

    private fun style() {
        val color = if (background) Color.BLACK else Color.TRANSPARENT
        view?.subtitleView?.setStyle(androidx.media3.ui.CaptionStyleCompat(Color.WHITE, color, Color.TRANSPARENT, androidx.media3.ui.CaptionStyleCompat.EDGE_TYPE_OUTLINE, Color.BLACK, null))
        view?.subtitleView?.setFixedTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, font)
        secondary?.textSize = font
        secondary?.setBackgroundColor(color)
    }

    private fun trackKey(type: Int, group: TrackGroup, index: Int): String {
        val f = group.getFormat(index)
        return "$type:${f.id ?: group.id}:${f.sampleMimeType}:${f.language}:${f.label}"
    }

    fun snapshot(): JSObject {
        val tracks = JSONArray()
        player?.currentTracks?.groups?.forEach { group ->
            if (group.type == C.TRACK_TYPE_AUDIO || group.type == C.TRACK_TYPE_TEXT) {
                repeat(group.length) { i ->
                    val f = group.getTrackFormat(i)
                    if (f.id?.contains("svl-delay:") == true) return@repeat
                    tracks.put(JSObject().put("id", trackKey(group.type, group.mediaTrackGroup, i))
                        .put("kind", if (group.type == C.TRACK_TYPE_AUDIO) "audio" else "subtitle")
                        .put("title", f.label ?: f.language ?: f.sampleMimeType ?: "轨道").put("formatId", f.id ?: "")
                        .put("selected", if(group.type==C.TRACK_TYPE_TEXT && originalSubtitleKey.isNotEmpty()) trackKey(group.type,group.mediaTrackGroup,i)==originalSubtitleKey || (originalSubtitleKey.startsWith("raw:") && (f.id==originalSubtitleKey.removePrefix("raw:") || f.id?.endsWith(":"+originalSubtitleKey.removePrefix("raw:"))==true)) else group.isTrackSelected(i)).put("supported", group.isTrackSupported(i)))
                }
            }
        }
        return JSObject().put("dualSubtitles",dual).put("subtitleFontSize",font).put("subtitleBackground",background)
            .put("loopStartMs",loopA ?: JSONObject.NULL).put("loopEndMs",loopB ?: JSONObject.NULL)
            .put("sessionId", sessionId).put("uri", uri)
            .put("revision", revision).put("userPaused", userPaused).put("paused", player?.playWhenReady != true)
            .put("mediaRevision",mediaRevision)
            .put("subtitleDelayMs",subtitleDelayMs)
            .put("foreground", (activity as AppCompatActivity).lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
            .put("windowFocused", activity.hasWindowFocus())
            .put("fullscreen", fullscreen)
            .put("positionMs", player?.currentPosition?.coerceAtLeast(0) ?: 0)
            .put("durationMs", player?.duration?.coerceAtLeast(0) ?: 0)
            .put("playing", player?.isPlaying == true).put("ended", player?.playbackState == Player.STATE_ENDED)
            .put("speed", player?.playbackParameters?.speed ?: 1f).put("tracks", tracks)
            .put("error", error ?: JSONObject.NULL)
    }

    private fun select(type: Int, key: String): Boolean {
        val current = player ?: return false
        val builder = current.trackSelectionParameters.buildUpon().clearOverridesOfType(type)
        if (key == "off") { current.trackSelectionParameters = builder.setTrackTypeDisabled(type, true).build(); return true }
        current.currentTracks.groups.filter { it.type == type }.forEach { group ->
            repeat(group.length) { i ->
                val raw = key.removePrefix("raw:"); val formatId = group.getTrackFormat(i).id ?: ""
                if (trackKey(type, group.mediaTrackGroup, i) == key || (key.startsWith("raw:") && (formatId == raw || formatId.endsWith(":$raw")))) {
                    current.trackSelectionParameters = builder.setTrackTypeDisabled(type, false).addOverride(TrackSelectionOverride(group.mediaTrackGroup, listOf(i))).build()
                    return true
                }
            }
        }
        return false
    }

    fun state(invoke: Invoke) { invoke.resolve(snapshot()) }
    fun control(invoke: Invoke, foreground: Boolean) {
        val args = invoke.parseArgs(VideoArgs::class.java)
        if (args.sessionId != sessionId) { invoke.reject("当前视频已切换，请重新操作。", "conflict"); return }
        when (args.action) {
            "dual_subtitles" -> { dual = args.value != 0.0; revision++ }
            "subtitle_font" -> {font=args.value.toFloat().coerceIn(14f,48f);style()}
            "subtitle_background" -> {background=args.value!=0.0;style()}
            "loop_a" -> {loopA=player?.currentPosition;loopB=null;scheduleLoop()}
            "loop_b" -> {val p=player?.currentPosition ?: 0;require(loopA!=null && p>loopA!!);loopB=p;scheduleLoop()}
            "loop_clear" -> {loopA=null;loopB=null;scheduleLoop()}

            "play" -> if (foreground) player?.apply { if (playbackState == Player.STATE_ENDED) seekTo(0); play() }
            "pause" -> pause(true)
            "stop" -> { pause(); val ending=snapshot(); destroy(); uri="";sessionId="";revision++;invoke.resolve(ending);return }
            "learning_offset" -> pause()
            "pause_internal" -> pause()
            "subtitle_delay" -> pause()
            "seek" -> player?.seekTo(args.value.toLong().coerceAtLeast(0))
            "speed" -> player?.setPlaybackSpeed(args.value.toFloat().coerceIn(0.25f, 3f))
            "volume" -> player?.volume = (args.value/100.0).toFloat().coerceIn(0f,1f)
            "hide" -> { pause(); if (fullscreen) setFullscreen(false); view?.visibility = View.GONE }
            "fullscreen" -> setFullscreen(!fullscreen)
            "track" -> player?.let { current ->
                val type = if (args.kind == "audio") C.TRACK_TYPE_AUDIO else C.TRACK_TYPE_TEXT
                val key = args.text.ifEmpty { "off" }; require(select(type,key))
                if (type == C.TRACK_TYPE_AUDIO) audioKey = key else {subtitleKey = key;originalSubtitleKey=if(subtitleDelayMs!=0L && key!="off") key else ""}
            }
        }
        invoke.resolve(snapshot())
    }

    /** Shifted WebVTT comes from the existing Rust index; Media3 still owns cue rendering. */
    fun renderSubtitle(invoke:Invoke) {
        val args=invoke.parseArgs(VideoArgs::class.java)
        require(args.sessionId==sessionId)
        val current=player ?: throw IllegalArgumentException("请先打开视频。")
        val item=current.currentMediaItem ?: throw IllegalArgumentException("视频尚未准备。")
        val configs=item.localConfiguration!!.subtitleConfigurations.filter {it.id?.startsWith("svl-delay:")!=true}.toMutableList()
        val hadGenerated=item.localConfiguration!!.subtitleConfigurations.size!=configs.size
        if(args.renderSubtitlePath.isEmpty() && !hadGenerated) {subtitleDelayMs=args.subtitleDelayMs;invoke.resolve(snapshot());return}
        val base=args.originalSubtitleKey.ifEmpty {originalSubtitleKey}
        if(args.renderSubtitlePath.isNotEmpty()) {
            val file=java.io.File(args.renderSubtitlePath).canonicalFile
            require(file.parentFile==java.io.File(activity.filesDir,"jobs").canonicalFile && file.name.startsWith("svl-shift-") && file.extension=="vtt")
            val id="svl-delay:${file.nameWithoutExtension}"
            configs.add(MediaItem.SubtitleConfiguration.Builder(Uri.fromFile(file)).setId(id).setMimeType(MimeTypes.TEXT_VTT).setLanguage("en").setLabel("校正字幕").build())
            originalSubtitleKey=base;subtitleKey="raw:$id"
        } else {originalSubtitleKey="";subtitleKey=base.ifEmpty {"off"}}
        subtitleDelayMs=args.subtitleDelayMs
        val position=current.currentPosition;val playing=current.playWhenReady
        selectionApplied=false;revision++;mediaRevision++
        current.setMediaItem(item.buildUpon().setSubtitleConfigurations(configs).build(),position)
        current.prepare();current.playWhenReady=playing
        invoke.resolve(snapshot())
    }

    fun viewport(invoke: Invoke) {
        val args = invoke.parseArgs(VideoArgs::class.java)
        if (args.sessionId == sessionId) { lastViewport = args; if (!fullscreen) applyViewport(args) }
        invoke.resolve()
    }
    private fun applyViewport(args: VideoArgs) {
        view?.apply {
            if (args.width <= 0 || args.height <= 0) visibility = View.GONE
            else {
                layoutParams = FrameLayout.LayoutParams((args.width * args.ratio).toInt(), (args.height * args.ratio).toInt()).apply {
                    leftMargin = (args.x * args.ratio).toInt(); topMargin = (args.y * args.ratio).toInt()
                }
                visibility = View.VISIBLE
            }
        }
    }
    private fun setFullscreen(value: Boolean) {
        interruptLearning()
        fullscreen = value; back.isEnabled = value
        view?.setFullscreenButtonState(value)
        val bars = WindowInsetsControllerCompat(activity.window, activity.window.decorView)
        bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (value) bars.hide(WindowInsetsCompat.Type.systemBars()) else bars.show(WindowInsetsCompat.Type.systemBars())
        activity.findViewById<ViewGroup>(android.R.id.content).setBackgroundColor(if (value) android.graphics.Color.BLACK else android.graphics.Color.TRANSPARENT)
        activity.requestedOrientation = if (value) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        if (value) view?.apply { layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT); visibility = View.VISIBLE }
        else lastViewport?.let { applyViewport(it) }
    }

    fun selectedAudio(): Pair<TrackGroup, Int>? {
        val group = player?.currentTracks?.groups?.find { it.type == C.TRACK_TYPE_AUDIO && it.isSelected } ?: return null
        return (0 until group.length).find { group.isTrackSelected(it) }?.let { Pair(group.mediaTrackGroup, it) }
    }
    fun capture(invoke: Invoke,io: Executor) {
        pause()
        val id = UUID.randomUUID().toString()
        val frame = JSObject().put("uri",uri).put("sessionId",sessionId).put("mediaRevision",mediaRevision).put("positionMs",player?.currentPosition ?: 0)
        fun save(bitmap:Bitmap,origin:String) = io.execute {
            try { invoke.resolve(MobileImages.save(activity,bitmap,id,origin).put("frame",frame)) }
            catch (_: Exception) { invoke.reject("暂停帧保存失败，请重新截图。", "capture_failed") }
        }
        val bitmapCue = player?.currentCues?.cues?.firstOrNull { it.bitmap != null }?.bitmap
        if (bitmapCue != null) { save(bitmapCue.copy(Bitmap.Config.ARGB_8888,false) ?: throw IllegalArgumentException("图片字幕无法复制。"),"当前图片字幕（没有可靠对白边界）"); return }
        val surface = view?.videoSurfaceView as? SurfaceView
        if (surface == null) { invoke.reject("当前视频画面不可截图。", "capture_failed"); return }
        val handler = Handler(Looper.getMainLooper())
        fun copy(remaining:Int) {
            if (!surface.holder.surface.isValid || surface.width <= 0 || surface.height <= 0) {
                if (remaining > 0) handler.postDelayed({copy(remaining-1)},150)
                else invoke.reject("请让暂停视频画面可见后再截图。", "capture_failed")
                return
            }
            val bitmap = Bitmap.createBitmap(surface.width,surface.height,Bitmap.Config.ARGB_8888)
            PixelCopy.request(surface,bitmap,{result ->
                if (result == PixelCopy.SUCCESS) save(bitmap,"视频暂停帧（没有可靠对白边界）")
                else { bitmap.recycle(); if (remaining>0) handler.postDelayed({copy(remaining-1)},150) else invoke.reject("当前暂停帧尚未准备完成，请重试。","capture_failed") }
            },handler)
        }
        copy(6)
    }
    fun subtitle(invoke: Invoke) {
        val args = invoke.parseArgs(VideoArgs::class.java)
        val subtitleUri=Uri.parse(args.subtitleUri)
        val privatePrepared=subtitleUri.scheme=="file" && java.io.File(subtitleUri.path ?: "").canonicalFile.let {
            it.isFile && it.toPath().startsWith(java.io.File(activity.filesDir,"subtitles").canonicalFile.toPath()) && it.name.startsWith("svl-prepared-") && it.extension=="vtt"
        }
        require(args.uri == uri && (subtitleUri.scheme=="content" || privatePrepared))
        val current = player ?: throw IllegalArgumentException("请先打开视频。")
        val item = current.currentMediaItem ?: throw IllegalArgumentException("视频尚未就绪。")
        val configs = item.localConfiguration!!.subtitleConfigurations.filter { it.id != args.subtitleUri && it.id?.startsWith("svl-delay:")!=true && !(privatePrepared && it.id?.startsWith("file://")==true && it.id?.contains("/svl-prepared-")==true) }.toMutableList()
        configs.add(MediaItem.SubtitleConfiguration.Builder(Uri.parse(args.subtitleUri)).setId(args.subtitleUri)
            .setMimeType(args.mime).setLanguage(args.language).setLabel(args.title).build())
        val position = current.currentPosition; val playing = current.playWhenReady
        if (args.language == "en" && args.select) {subtitleKey = "raw:${args.subtitleUri}";originalSubtitleKey=""}
        selectionApplied = false
        current.setMediaItem(item.buildUpon().setSubtitleConfigurations(configs).build(),position)
        current.prepare(); current.playWhenReady = playing
        invoke.resolve(snapshot())
    }
    fun pause(user: Boolean = false) { revision++; pendingPause = if (user) "user" else "internal"; userPaused = user; player?.pause() }
    fun interruptLearning() {revision++;userPaused=false}
    fun destroy(keepFullscreen: Boolean = false) {
        loopHandler.removeCallbacks(loopTick)
        secondary = null
        pauseActions = null
        if (fullscreen && !keepFullscreen) setFullscreen(false)
        (view?.parent as? ViewGroup)?.removeView(view)
        view?.player = null
        view = null
        player?.release()
        player = null
    }
}
