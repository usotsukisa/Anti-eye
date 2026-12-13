package com.antieye.app

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(EyeGuardPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
