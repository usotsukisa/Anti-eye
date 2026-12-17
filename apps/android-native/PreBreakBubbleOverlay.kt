package com.antieye.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs

/**
 * Android 15 秒远眺前预告 & 远眺倒计时灵动悬浮气泡（Material You 胶囊样式）：
 * - 不抢占焦点（FLAG_NOT_FOCUSABLE），刷视频/聊天完全不打断；
 * - 实时每秒跳动倒计时（15s -> 14s -> ...），支持一键「推迟 5m」或「✕」收起；
 * - 支持手指拖拽移动位置；
 * - 若未授予「显示在其他应用上层」权限则安全返回 false，自动回退为通知栏横幅。
 */
class PreBreakBubbleOverlay(
    private val context: Context,
    private val onSnooze: () -> Unit,
    private val onDismissByUser: () -> Unit,
) {
    private val wm: WindowManager by lazy {
        context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    }

    private var rootView: LinearLayout? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private var labelView: TextView? = null
    private var snoozeBtn: TextView? = null
    private var currentMode: String = ""

    fun canShow(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(context)
        } else {
            true
        }
    }

    fun isShowing(): Boolean = rootView != null

    /**
     * 显示或实时更新悬浮气泡：
     * mode = "warn" (休息前 15s 预告) | "resting" (远眺倒计时中) | "preview" (设置页试看)
     */
    fun showOrUpdate(mode: String, remainSec: Int): Boolean {
        if (!canShow()) return false
        try {
            if (rootView == null) {
                createAndAttachBubble(mode, remainSec)
            } else {
                updateBubbleVisual(mode, remainSec)
            }
            return true
        } catch (_: Exception) {
            dismiss()
            return false
        }
    }

    fun dismiss() {
        val v = rootView ?: return
        rootView = null
        labelView = null
        snoozeBtn = null
        currentMode = ""
        try {
            wm.removeViewImmediate(v)
        } catch (_: Exception) {
            try {
                wm.removeView(v)
            } catch (_: Exception) {
            }
        }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics
        ).toInt()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun createAndAttachBubble(mode: String, remainSec: Int) {
        val isNight = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES

        val container = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(9), dp(10), dp(9))
            elevation = dp(10).toFloat()
        }

        val textLabel = TextView(context).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            setPadding(0, 0, dp(10), 0)
        }

        val snooze = TextView(context).apply {
            text = "推迟 5m"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            setPadding(dp(11), dp(5), dp(11), dp(5))
            setOnClickListener {
                dismiss()
                onSnooze()
            }
        }

        val closeBtn = TextView(context).apply {
            text = "✕"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(dp(9), dp(4), dp(5), dp(4))
            setTextColor(if (isNight) Color.parseColor("#B0C0B4") else Color.parseColor("#4E5F53"))
            setOnClickListener {
                dismiss()
                onDismissByUser()
            }
        }

        container.addView(textLabel)
        container.addView(snooze)
        container.addView(closeBtn)

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            x = 0
            y = dp(44)
        }

        // 支持轻拖调整气泡位置，绝不挡视线
        var downRawX = 0f
        var downRawY = 0f
        var startX = 0
        var startY = 0
        var dragging = false

        container.setOnTouchListener { _: View, event: MotionEvent ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startX = params.x
                    startY = params.y
                    dragging = false
                    false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - downRawX).toInt()
                    val dy = (event.rawY - downRawY).toInt()
                    if (abs(dx) > dp(6) || abs(dy) > dp(6)) {
                        dragging = true
                        params.x = startX + dx
                        params.y = (startY + dy).coerceAtLeast(dp(20))
                        try {
                            wm.updateViewLayout(container, params)
                        } catch (_: Exception) {
                        }
                    }
                    dragging
                }
                else -> dragging
            }
        }

        rootView = container
        layoutParams = params
        labelView = textLabel
        snoozeBtn = snooze

        updateBubbleVisual(mode, remainSec)

        container.alpha = 0f
        container.translationY = -dp(20).toFloat()
        wm.addView(container, params)
        container.animate()
            .alpha(1f)
            .translationY(0f)
            .setDuration(220L)
            .start()
    }

    private fun updateBubbleVisual(mode: String, remainSec: Int) {
        val container = rootView ?: return
        val label = labelView ?: return
        val snooze = snoozeBtn ?: return

        val sec = remainSec.coerceAtLeast(0)
        label.text = when (mode) {
            "resting" -> "🌿 远眺放松 · ${sec}s"
            "preview" -> "👁 ${sec}s 后开始远眺（预览）"
            else -> "👁 ${sec}s 后开始远眺"
        }

        if (mode == currentMode) return
        currentMode = mode

        val isNight = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES

        val bgColor: Int
        val borderColor: Int
        val textColor: Int
        val btnBgColor: Int
        val btnTextColor: Int

        if (mode == "resting") {
            bgColor = Color.parseColor("#EB1F5B3E")
            borderColor = Color.parseColor("#66AEF2CB")
            textColor = Color.parseColor("#F4FFF8")
            btnBgColor = Color.parseColor("#33FFFFFF")
            btnTextColor = Color.parseColor("#FFFFFF")
        } else if (isNight) {
            bgColor = Color.parseColor("#EC1A241E")
            borderColor = Color.parseColor("#6693D5B0")
            textColor = Color.parseColor("#E8F5EC")
            btnBgColor = Color.parseColor("#2A6A4C")
            btnTextColor = Color.parseColor("#FFFFFF")
        } else {
            bgColor = Color.parseColor("#F5F6FBF4")
            borderColor = Color.parseColor("#882A6A4C")
            textColor = Color.parseColor("#14281D")
            btnBgColor = Color.parseColor("#2A6A4C")
            btnTextColor = Color.parseColor("#FFFFFF")
        }

        container.background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(999).toFloat()
            setColor(bgColor)
            setStroke(dp(1), borderColor)
        }
        label.setTextColor(textColor)

        snooze.background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(999).toFloat()
            setColor(btnBgColor)
        }
        snooze.setTextColor(btnTextColor)
    }
}
