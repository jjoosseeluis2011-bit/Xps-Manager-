package com.xpsmanager.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/** Keeps the USB MIDI port open while another app is in front or the screen locks. */
class MidiRecordService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val channelId = "xps-midi"
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(
                NotificationChannel(channelId, "Gravação MIDI", NotificationManager.IMPORTANCE_LOW),
            )
        }
        val open = PendingIntent.getActivity(
            this,
            3,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0),
        )
        val notification = Notification.Builder(this, channelId)
            .setContentTitle("XPS Manager gravando MIDI")
            .setContentText(MidiHub.deviceName.ifBlank { "Aguardando notas do teclado USB" })
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(41, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        } else {
            startForeground(41, notification)
        }
        return START_STICKY
    }

    override fun onDestroy() {
        // Não finalizar nem apagar a sessão quando o Android recriar o serviço.
        // A Activity/ponte envia midiStop explicitamente ao usuário encerrar.
        super.onDestroy()
    }
}
