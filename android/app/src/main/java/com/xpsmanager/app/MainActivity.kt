package com.xpsmanager.app

import android.content.Intent
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts

/**
 * Casca Android do XPS Manager.
 * A interface é a mesma biblioteca offline. Esta activity acrescenta
 * a ponte do pendrive e a ponte MIDI USB.
 */
class MainActivity : ComponentActivity() {
    private lateinit var bridge: UsbBridge
    private var midi: MidiBridge? = null

    private val treeLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        bridge.onTree(result.data?.data)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.allowFileAccess = true
        bridge = UsbBridge(this, web, treeLauncher)
        midi = MidiBridge(this, web)
        web.addJavascriptInterface(NativeRouter(bridge, midi!!), "XpsNative")
        web.loadUrl("file:///android_asset/www/index.html")
        setContentView(web)
        if (intent?.action == Intent.ACTION_VIEW || intent?.action == "android.hardware.usb.action.USB_DEVICE_ATTACHED") {
            web.evaluateJavascript("window.__xpsUsbEvent && window.__xpsUsbEvent()", null)
        }
    }

    override fun onDestroy() {
        midi?.dispose()
        super.onDestroy()
    }
}

class NativeRouter(private val usb: UsbBridge, private val midi: MidiBridge) {
    @JavascriptInterface
    fun invoke(id: String, method: String, payload: String) {
        if (method.startsWith("midi")) midi.invoke(id, method, payload)
        else usb.invoke(id, method, payload)
    }
}
