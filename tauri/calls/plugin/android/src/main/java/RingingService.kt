package app.kit.calls

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat

/**
 * Keeps the app running while the phone rings, with the ringing notification as its own, so the server is asked once a
 * second with no window open. It is Android's short service, which needs no permission of its own and no word in Google
 * Play's declarations; Android ends one after about three minutes, and a ring is over long before. Quiet, it goes on
 * without the notification until the phone's last word to the server is heard.
 */
internal class RingingService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val calls = Calls.from(this)
        calls.service = this
        val notification = calls.ringing
        // A caller who gave up before Android started the service: it must still show a notification once, or Android
        // ends the app, so it shows a silent one for the instant before it stops.
        ServiceCompat.startForeground(
            this, NOTIFICATION, notification ?: calls.nothing(),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE else 0,
        )
        if (notification == null) {
            quiet()
            calls.restIfDone()
        }
        return START_NOT_STICKY
    }

    fun quiet() = ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)

    override fun onTimeout(startId: Int) {
        note("Android ended the ringing service for its length")
        quiet()
        stopSelf()
    }

    override fun onDestroy() {
        val calls = Calls.from(this)
        if (calls.service === this) calls.service = null
        super.onDestroy()
    }

    companion object {
        /** The ringing notification's id: one call rings at a time. */
        const val NOTIFICATION = 0x63616c6c
    }
}

/** Decline on the notification. */
internal class DeclineReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.ringId() ?: return
        note("declined on the notification")
        val calls = Calls.from(context)
        if (calls.holds(id)) calls.happened(RingEvent.HungUp(id)) else calls.endLeftBehind()
    }
}
