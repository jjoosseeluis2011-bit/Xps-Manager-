package com.xpsmanager.app

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.media.midi.MidiDevice
import android.media.midi.MidiDeviceInfo
import android.media.midi.MidiManager
import android.media.midi.MidiReceiver
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONArray
import org.json.JSONObject

/**
 * USB MIDI is not the same thing as the flash-drive folder.
 * Android hands a class-compliant keyboard to one client at a time.
 */
object MidiHub {
    @Volatile var recording = false
    @Volatile var paused = false
    @Volatile var connected = false
    @Volatile var deviceName = ""
    @Volatile var lastError = ""
    val events = ArrayList<JSONObject>()
    var baseNano = 0L
    var accumulatedMs = 0L
    var device: MidiDevice? = null

    fun nowMs(): Long {
        if (!recording) return 0L
        if (paused) return accumulatedMs
        return accumulatedMs + (System.nanoTime() - baseNano) / 1_000_000L
    }

    @Synchronized fun begin() {
        events.clear()
        accumulatedMs = 0L
        baseNano = System.nanoTime()
        paused = false
        recording = true
    }

    @Synchronized fun pause() {
        if (!recording || paused) return
        accumulatedMs = nowMs()
        paused = true
    }

    @Synchronized fun resume() {
        if (!recording || !paused) return
        baseNano = System.nanoTime()
        paused = false
    }

    @Synchronized fun finish(): JSONArray {
        recording = false
        paused = false
        val copy = JSONArray()
        events.forEach { copy.put(it) }
        events.clear()
        return copy
    }

    @Synchronized fun drain(): JSONArray {
        val copy = JSONArray()
        events.forEach { copy.put(it) }
        events.clear()
        return copy
    }

    fun push(kind: String, ch: Int, a: Int, b: Int, whenNano: Long) {
        if (!recording || paused) return
        val t = (if (whenNano > 0) accumulatedMs + (whenNano - baseNano) / 1_000_000.0 else nowMs().toDouble()).coerceAtLeast(0.0)
        synchronized(this) {
            events.add(
                JSONObject()
                    .put("t", t)
                    .put("kind", kind)
                    .put("ch", ch)
                    .put("a", a)
                    .put("b", b),
            )
        }
    }
}

class MidiBridge(private val activity: MainActivity, private val webView: WebView) {
    private val main = Handler(Looper.getMainLooper())
    private val usb = activity.getSystemService(Context.USB_SERVICE) as UsbManager
    private val midi = activity.getSystemService(Context.MIDI_SERVICE) as? MidiManager
    private var output: android.media.midi.MidiOutputPort? = null

    private val permissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != ACTION_USB) return
            val device = if (Build.VERSION.SDK_INT >= 33) {
                intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
            }
            if (device != null && intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) {
                openFirstDevice()
            } else {
                MidiHub.lastError = "Permissão USB do teclado negada."
            }
        }
    }

    init {
        val filter = IntentFilter(ACTION_USB)
        if (Build.VERSION.SDK_INT >= 33) {
            activity.registerReceiver(permissionReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("DEPRECATION")
            activity.registerReceiver(permissionReceiver, filter)
        }
    }

    fun dispose() {
        try {
            activity.unregisterReceiver(permissionReceiver)
        } catch (_: Exception) {
        }
        // A porta MIDI pertence ao processo/serviço, não à Activity/WebView.
        // Não fechar aqui: rotação, recriação da Activity ou retorno do Moises
        // não podem encerrar uma gravação em andamento.
    }

    @JavascriptInterface
    fun invoke(id: String, method: String, payload: String) {
        activity.runOnUiThread {
            try {
                when (method) {
                    "midiStatus" -> resolve(id, true, data = status())
                    "midiRequest" -> {
                        requestAccess()
                        resolve(id, true, data = status())
                    }
                    "midiStart" -> {
                        requestAccess()
                        MidiHub.begin()
                        val intent = Intent(activity, MidiRecordService::class.java)
                        if (Build.VERSION.SDK_INT >= 26) activity.startForegroundService(intent) else activity.startService(intent)
                        resolve(id, true, data = status())
                    }
                    "midiPause" -> {
                        MidiHub.pause()
                        resolve(id, true, data = JSONObject())
                    }
                    "midiResume" -> {
                        MidiHub.resume()
                        resolve(id, true, data = JSONObject())
                    }
                    "midiPoll" -> resolve(id, true, data = JSONObject().put("now", MidiHub.nowMs()).put("events", MidiHub.drain()))
                    "midiStop" -> {
                        val end = MidiHub.nowMs()
                        val events = MidiHub.finish()
                        activity.stopService(Intent(activity, MidiRecordService::class.java))
                        resolve(
                            id,
                            true,
                            data = JSONObject()
                                .put("now", end)
                                .put("events", events)
                                .put("deviceName", MidiHub.deviceName),
                        )
                    }
                    else -> resolve(id, false, "Operação MIDI desconhecida.")
                }
            } catch (error: Exception) {
                resolve(id, false, error.message ?: "Falha no MIDI USB.")
            }
        }
    }

    private fun status(): JSONObject {
        refreshName()
        return JSONObject()
            .put("connected", MidiHub.connected)
            .put("name", MidiHub.deviceName)
            .put("recording", MidiHub.recording)
            .put(
                "note",
                "O Android entrega o teclado USB MIDI a um aplicativo de cada vez. Se outro app, como o Moises, estiver com o cabo, esta gravação não recebe notas. Feche o outro app e conecte de novo.",
            )
    }

    private fun refreshName() {
        val found = midi?.devices?.firstOrNull { it.outputPortCount > 0 }
        MidiHub.connected = found != null || MidiHub.device != null
        if (found != null && MidiHub.deviceName.isBlank()) MidiHub.deviceName = label(found)
    }

    private fun requestAccess() {
        val manager = midi ?: error("Este Android não tem a API MIDI.")
        val pending = manager.devices.firstOrNull { it.outputPortCount > 0 }
        if (pending != null) {
            openFirstDevice()
            return
        }
        val usbDevice = usb.deviceList.values.firstOrNull { looksLikeMidi(it) }
            ?: return
        if (!usb.hasPermission(usbDevice)) {
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
            val intent = PendingIntent.getBroadcast(activity, 7, Intent(ACTION_USB).setPackage(activity.packageName), flags)
            usb.requestPermission(usbDevice, intent)
            return
        }
        openFirstDevice()
    }

    private fun looksLikeMidi(device: UsbDevice): Boolean {
        for (index in 0 until device.interfaceCount) {
            val face = device.getInterface(index)
            if (face.interfaceClass == 1 && face.interfaceSubclass == 3) return true
        }
        return false
    }

    private fun label(info: MidiDeviceInfo): String {
        val properties = info.properties
        return properties.getString(MidiDeviceInfo.PROPERTY_NAME)
            ?: properties.getString(MidiDeviceInfo.PROPERTY_PRODUCT)
            ?: "Teclado MIDI"
    }

    @SuppressLint("NewApi")
    private fun openFirstDevice() {
        val manager = midi ?: return
        if (MidiHub.device != null) return
        val info = manager.devices.firstOrNull { it.outputPortCount > 0 } ?: run {
            MidiHub.connected = false
            MidiHub.lastError = "Nenhum teclado MIDI USB encontrado."
            return
        }
        manager.openDevice(info, { opened ->
            MidiHub.device = opened
            MidiHub.deviceName = label(info)
            MidiHub.connected = true
            MidiHub.lastError = ""
            val port = opened.openOutputPort(0) ?: return@openDevice
            output = port
            port.connect(object : MidiReceiver() {
                override fun onSend(msg: ByteArray, offset: Int, count: Int, timestamp: Long) {
                    parse(msg, offset, count, timestamp)
                }
            })
        }, main)
    }

    private fun parse(msg: ByteArray, offset: Int, count: Int, timestamp: Long) {
        if (count <= 0) return
        var index = offset
        val end = offset + count
        var running = 0
        while (index < end) {
            var status = msg[index].toInt() and 0xff
            if (status and 0x80 != 0) {
                index += 1
                if (status < 0xf0) running = status
            } else if (running != 0) {
                status = running
            } else break
            if (status == 0xf0 || status == 0xf7) break
            val hi = status and 0xf0
            val ch = status and 0x0f
            val size = if (hi == 0xc0 || hi == 0xd0) 1 else 2
            if (index + size > end) break
            val a = msg[index].toInt() and 0x7f
            val b = if (size == 2) msg[index + 1].toInt() and 0x7f else 0
            index += size
            when (hi) {
                0x90 -> if (b > 0) MidiHub.push("noteon", ch, a, b, timestamp) else MidiHub.push("noteoff", ch, a, 0, timestamp)
                0x80 -> MidiHub.push("noteoff", ch, a, b, timestamp)
                0xb0 -> MidiHub.push("cc", ch, a, b, timestamp)
                0xe0 -> MidiHub.push("pitch", ch, 0, (a or (b shl 7)) - 8192, timestamp)
                0xc0 -> MidiHub.push("program", ch, a, 0, timestamp)
                0xd0 -> MidiHub.push("pressure", ch, a, 0, timestamp)
                0xa0 -> MidiHub.push("after", ch, a, b, timestamp)
            }
        }
    }

    private fun resolve(id: String, ok: Boolean, error: String? = null, data: Any? = null) {
        val body = JSONObject().put("ok", ok)
        if (error != null) body.put("error", error)
        if (data is JSONObject) body.put("data", data)
        else if (data is JSONArray) body.put("data", data)
        val quoted = JSONObject.quote(body.toString())
        webView.post {
            webView.evaluateJavascript("window.__xpsResolve && window.__xpsResolve(${JSONObject.quote(id)}, $quoted)", null)
        }
    }

    companion object {
        const val ACTION_USB = "com.xpsmanager.app.MIDI_USB"
    }
}
