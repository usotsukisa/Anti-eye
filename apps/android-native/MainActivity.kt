package com.antieye.app

import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(EyeGuardPlugin::class.java)
        super.onCreate(savedInstanceState)

        // 完美适配 Android 14/15/16 Edge-to-Edge，杜绝顶栏被刘海/状态栏遮挡、底栏被手势条遮挡
        val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val surfaceColor = if (isNight) Color.parseColor("#101511") else Color.parseColor("#F6FBF4")

        window.decorView.setBackgroundColor(surfaceColor)
        @Suppress("DEPRECATION")
        window.statusBarColor = surfaceColor
        @Suppress("DEPRECATION")
        window.navigationBarColor = surfaceColor

        val insetsController = WindowCompat.getInsetsController(window, window.decorView)
        insetsController.isAppearanceLightStatusBars = !isNight
        insetsController.isAppearanceLightNavigationBars = !isNight

        val rootView = findViewById<View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(rootView) { view, windowInsets ->
            val bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            windowInsets
        }
    }
}
