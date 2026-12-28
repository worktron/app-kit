package app.kit.calls

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors

internal const val TAG = "app_kit_calls"

/** A line in Android's log, starting `[calls]` as every half's does, with the call's id and never its secret. */
internal fun note(what: String, call: String? = null) {
    Log.i(TAG, if (call == null) "[calls] $what" else "[calls] $what ($call)")
}

/** The call's screen, while it is there. */
internal interface CallScreen {
    val id: UUID?
    fun askUnlock()
    fun close()
}

/**
 * The phone's ringing: the message, the notification that rings with the call's screen over the lock screen, and the
 * server's word on it. RingRules.kt decides; this tells it what happened and does what it says. One for the process,
 * which a message starts with no window and no page, so nothing here waits for Tauri. Everything runs on the main
 * thread but the requests.
 */
@SuppressLint("StaticFieldLeak") // The application's own context, which lives as long as the process.
internal object Calls {
    private const val RINGING_CHANNEL = "app-kit-calls"
    private const val MISSED_CHANNEL = "app-kit-missed-calls"
    private const val MISSED_TAG = "app-kit-missed-call"

    /**
     * When Android itself removes a ring whose app died. Well after the ring ends by itself: when Android's own time for a
     * notification comes as the app removes it, Android 16 removes the next notification in its list of times instead,
     * such as an earlier missed call.
     */
    private const val LEFT_BEHIND_SECONDS = RING_SECONDS + 15
    private val VIBRATION = longArrayOf(0, 1000, 1000)
    private const val KEPT = "app-kit-calls"
    private const val KEPT_SITE = "site"
    /** Longer than any ring with its last word, so a fault here never keeps the phone awake. */
    private const val AWAKE_MS = 120_000L

    private val main = Handler(Looper.getMainLooper())
    private val requests = Executors.newCachedThreadPool()
    private var context: Context? = null
    private var rules = RingRules()
    private val words = LastWords()
    private var asking: UUID? = null
    private var awake: PowerManager.WakeLock? = null

    var screen: CallScreen? = null
    var service: RingingService? = null
    /** The notification that rings, which the service shows, or none when nothing rings. */
    var ringing: Notification? = null
        private set
    /** Tells the page an address waits for it. */
    var onAddress: () -> Unit = {}
    private var keptAddress: String? = null

    /** The application's context, from whichever part of the plugin Android started first. */
    fun from(context: Context): Calls {
        if (this.context == null) this.context = context.applicationContext
        return this
    }

    private val app: Context get() = checkNotNull(context) { "the calls plugin has no context yet" }

    // The site

    /** Keep the shell's site, which only the app's own start knows and a message that starts the app needs. */
    fun keepSite(site: String) {
        if (readSite(site, debuggable()) == null) note("the site $site is not https${if (debuggable()) " or http" else ""}: this app will not ring")
        app.getSharedPreferences(KEPT, Context.MODE_PRIVATE).edit().putString(KEPT_SITE, site).apply()
    }

    fun site(): URI? = readSite(app.getSharedPreferences(KEPT, Context.MODE_PRIVATE).getString(KEPT_SITE, null), debuggable())

    fun debuggable(): Boolean = app.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0

    // What happened, and what to do

    /** A message to ring, from Firebase's thread. Done once the ringing has started, while Android still lets it start. */
    fun pushed(data: Map<String, String>) {
        val done = java.util.concurrent.CountDownLatch(1)
        main.post {
            try {
                ring(data)
            } finally {
                done.countDown()
            }
        }
        if (Looper.myLooper() != Looper.getMainLooper()) done.await(5, java.util.concurrent.TimeUnit.SECONDS)
    }

    private fun ring(data: Map<String, String>) {
        val ring = readRing(data, site())
        if (ring == null) {
            note("a message that cannot ring: its call, address, ring or secret is missing or not on the site")
            return
        }
        if (!notificationsAllowed()) {
            note("notifications are off for this app, so Android shows no call", ring.call)
            return
        }
        stayAwake()
        happened(RingEvent.Pushed(ring, UUID.randomUUID()))
    }

    fun happened(event: RingEvent) {
        val call = rules.call
        for (act in rules.take(event)) perform(act, call)
        restIfDone()
    }

    fun holds(id: UUID): Boolean = rules.holds(id)
    fun answered(id: UUID): Boolean = rules.answered(id)

    /** `call` is the call the phone held when it happened, for the log. */
    private fun perform(act: RingAct, call: String?) {
        when (act) {
            is RingAct.Show -> show(act.id, act.ring)
            is RingAct.Quiet -> {
                note("answered", call)
                quiet()
            }
            is RingAct.AskUnlock -> screen?.takeIf { it.id == act.id }?.askUnlock()
            is RingAct.End -> {
                note("the call's ring and screen are gone", call)
                quiet()
                screen?.takeIf { it.id == act.id }?.close()
            }
            is RingAct.StartAsking -> {
                asking = act.id
                ask(act.id, act.ring)
            }
            is RingAct.StopAsking -> asking = null
            is RingAct.StartTimer -> main.postDelayed({ happened(RingEvent.TimeUp(act.id, act.timer)) }, act.timer.seconds * 1000L)
            is RingAct.Tell -> {
                words.say(act.told, act.id)
                tell(act.id, act.ring, act.told, 1)
            }
            is RingAct.LeaveMissed -> leaveMissed(act.ring)
            is RingAct.Open -> {
                note("handed to the page: ${act.address}", call)
                openPage(screen as? Context ?: app, act.address)
            }
        }
    }

    /** Lets the phone sleep and the service end once nothing rings and every word has been said. */
    fun restIfDone() {
        if (rules.call != null || words.waiting) return
        service?.stopSelf()
        awake?.takeIf { it.isHeld }?.release()
        awake = null
    }

    private fun stayAwake() {
        if (awake?.isHeld == true) return
        val power = app.getSystemService(PowerManager::class.java)
        awake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "app-kit:call").apply {
            setReferenceCounted(false)
            acquire(AWAKE_MS)
        }
    }

    // Ringing

    private fun show(id: UUID, ring: Ring) {
        val notification = notificationFor(id, ring)
        ringing = notification
        try {
            ContextCompat.startForegroundService(app, Intent(app, RingingService::class.java))
            note("ringing${if (fullScreenAllowed()) "" else ", with no full screen, which Android does not allow this app"}", ring.call)
        } catch (error: IllegalStateException) {
            // Android 12 and later refuse the service when the message came without its high priority. The notification
            // still rings, for as long as Android leaves the app running, and never longer than a ring.
            note("ringing with no service: ${error.message}", ring.call)
            notify(null, RingingService.NOTIFICATION, notification)
        }
    }

    private fun quiet() {
        ringing = null
        service?.quiet()
        NotificationManagerCompat.from(app).cancel(RingingService.NOTIFICATION)
    }

    /**
     * Ends a ring whose app's process ended while it rang with no service, once its Decline or Answer starts the app
     * again: nothing here knows that call any more, and its notification would ring on until its own time is up.
     */
    fun endLeftBehind() {
        if (rules.call == null) quiet()
    }

    private fun notificationFor(id: UUID, ring: Ring): Notification {
        val name = ring.name.ifEmpty { appName(app) }
        val caller = Person.Builder().setName(name).setImportant(true).build()
        val screen = screenIntent(id, name, answer = false)
        val decline = Intent(app, DeclineReceiver::class.java).setData(uri(id)).putExtra(EXTRA_ID, id.toString())
        val notification = NotificationCompat.Builder(app, channel(ringingChannel()))
            .setSmallIcon(R.drawable.app_kit_call)
            .setStyle(
                NotificationCompat.CallStyle.forIncomingCall(
                    caller,
                    PendingIntent.getBroadcast(app, 0, decline, PENDING),
                    PendingIntent.getActivity(app, 1, screenIntent(id, name, answer = true), PENDING),
                )
            )
            // Not `setIsVideo`, which names the button "Video": it says Answer, as the call's screen does.
            .setContentText(app.getString(R.string.app_kit_calls_incoming))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            // For Android 7, which has no channels. Later Androids read the channel's.
            .setSound(android.provider.Settings.System.DEFAULT_RINGTONE_URI, android.media.AudioManager.STREAM_RING)
            .setVibrate(VIBRATION)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setFullScreenIntent(PendingIntent.getActivity(app, 0, screen, PENDING), true)
            .setContentIntent(PendingIntent.getActivity(app, 0, screen, PENDING))
            .setOngoing(true)
            .setTimeoutAfter(LEFT_BEHIND_SECONDS * 1000L)
            .build()
        // The ringtone goes on until the call is over, as a phone's does.
        notification.flags = notification.flags or Notification.FLAG_INSISTENT
        return notification
    }

    /** A notification that says and sounds nothing, for a service Android started after its call was over. */
    fun nothing(): Notification = NotificationCompat.Builder(app, channel(missedChannel())).setSmallIcon(R.drawable.app_kit_call).setSilent(true).build()

    private fun screenIntent(id: UUID, name: String, answer: Boolean): Intent =
        Intent(app, IncomingCallActivity::class.java)
            .setAction(if (answer) IncomingCallActivity.ANSWER else IncomingCallActivity.SHOW)
            .setData(uri(id))
            .putExtra(EXTRA_ID, id.toString())
            .putExtra(EXTRA_NAME, name)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)

    /** One ring's own address, so Android never hands one call's buttons another call's id. */
    private fun uri(id: UUID): Uri = Uri.parse("app-kit-call:$id")

    /** The channel of the ring, with the phone's own ringtone. The person can change both in Android's settings. */
    private fun ringingChannel(): NotificationChannelCompat =
        NotificationChannelCompat.Builder(RINGING_CHANNEL, NotificationManagerCompat.IMPORTANCE_HIGH)
            .setName(app.getString(R.string.app_kit_calls_ringing_channel))
            .setSound(
                android.provider.Settings.System.DEFAULT_RINGTONE_URI,
                android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            .setVibrationEnabled(true)
            .setVibrationPattern(VIBRATION)
            .build()

    private fun missedChannel(): NotificationChannelCompat =
        NotificationChannelCompat.Builder(MISSED_CHANNEL, NotificationManagerCompat.IMPORTANCE_DEFAULT)
            .setName(app.getString(R.string.app_kit_calls_missed_channel))
            .setSound(null, null)
            .setVibrationEnabled(false)
            .build()

    /** Makes the channel, which changes nothing when Android has it already, and gives its id. */
    private fun channel(channel: NotificationChannelCompat): String {
        NotificationManagerCompat.from(app).createNotificationChannel(channel)
        return channel.id
    }

    /** Whether Android shows this app's calls: its notifications are on, and so is the ring's own channel. */
    fun notificationsAllowed(): Boolean {
        val manager = NotificationManagerCompat.from(app)
        val ringing = manager.getNotificationChannelCompat(channel(ringingChannel()))
        return manager.areNotificationsEnabled() && ringing?.importance != NotificationManagerCompat.IMPORTANCE_NONE
    }

    /** Whether a call may take the whole screen of a locked phone, which Android 14 and later let the person refuse. */
    fun fullScreenAllowed(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE || app.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()

    @SuppressLint("MissingPermission") // A phone that refused notifications never gets this far (notificationsAllowed).
    private fun notify(tag: String?, id: Int, notification: Notification) = NotificationManagerCompat.from(app).notify(tag, id, notification)

    /** Leave a missed call's notification, with no sound, one per call. */
    private fun leaveMissed(ring: Ring) {
        val missed = ring.missed ?: return note("a missed call with no words: no notification", ring.call)
        val open = Intent(app, OpenPageActivity::class.java).setData(Uri.parse("app-kit-missed-call:${Uri.encode(ring.call)}"))
        notify(
            "$MISSED_TAG-${ring.call}", 0,
            NotificationCompat.Builder(app, channel(missedChannel()))
                .setSmallIcon(R.drawable.app_kit_call)
                .setContentTitle(missed.title)
                .setContentText(missed.body)
                .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
                .setContentIntent(PendingIntent.getActivity(app, 0, open, PENDING))
                .setAutoCancel(true)
                .build(),
        )
        note("left a missed call's notification", ring.call)
    }

    // The server's word

    /** Ask whether the call still rings, now and then once a second, one question at a time. */
    private fun ask(id: UUID, ring: Ring) {
        if (asking != id) return
        val asked = SystemClock.elapsedRealtime()
        post(ring, ringBody(ring, id)) { status, body ->
            if (asking != id) return@post
            val answer = readAnswer(status, body)
            if (answer is StillRinging.No) note("the server says the call is over", ring.call)
            happened(RingEvent.Heard(id, answer))
            main.postDelayed({ ask(id, ring) }, maxOf(0, ASK_SECONDS * 1000 - (SystemClock.elapsedRealtime() - asked)))
        }
    }

    /** Tell the server what the person did, again when it did not hear and nothing has been said since. */
    private fun tell(id: UUID, ring: Ring, told: Told, tries: Int) {
        if (!words.stands(told, id)) return note("not told again: ${told.name}, since something was said after it", ring.call)
        post(ring, ringBody(ring, id, told)) { status, body ->
            if (!words.stands(told, id)) return@post
            note("told the server ${told.name}: ${status ?: "no answer"}", ring.call)
            val wait = tellAgain(tries, status)
            if (wait != null) {
                main.postDelayed({ tell(id, ring, told, tries + 1) }, wait * 1000L)
                return@post
            }
            words.settle(told, id)
            if (told == Told.answered && heard(status)) happened(RingEvent.HeardOfAnswer(id, readAnswer(status, body))) else restIfDone()
        }
    }

    /** One POST to the ring's address. It follows no redirect, so a ring's secret goes only to the shell's site. */
    private fun post(ring: Ring, body: String, answered: (Int?, String?) -> Unit) {
        requests.execute {
            var status: Int? = null
            var text: String? = null
            try {
                val connection = URL(ring.asks).openConnection() as HttpURLConnection
                try {
                    connection.requestMethod = "POST"
                    connection.instanceFollowRedirects = false
                    connection.connectTimeout = ASK_LIMIT_SECONDS * 1000
                    connection.readTimeout = ASK_LIMIT_SECONDS * 1000
                    connection.setRequestProperty("Content-Type", "application/json")
                    connection.doOutput = true
                    connection.outputStream.use { it.write(body.toByteArray()) }
                    val answer = connection.responseCode
                    if (answer == 200) text = connection.inputStream.use { it.readBytes().toString(Charsets.UTF_8) }
                    status = answer
                } finally {
                    connection.disconnect()
                }
            } catch (error: IOException) {
                note("no answer from the server: ${error.javaClass.simpleName}", ring.call)
            }
            main.post { answered(status, text) }
        }
    }

    // The page

    /** Keep a page for the app's web page to take, and bring the app forward. */
    fun openPage(from: Context, address: String) {
        keptAddress = address
        onAddress()
        val launch = app.packageManager.getLaunchIntentForPackage(app.packageName) ?: return note("this app has no window to open")
        from.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION))
    }

    /** The address kept for the page, once. */
    fun takeAddress(): String? = keptAddress.also { keptAddress = null }

    const val EXTRA_ID = "app.kit.calls.id"
    const val EXTRA_NAME = "app.kit.calls.name"
    private const val PENDING = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
}

internal fun appName(context: Context): String = context.applicationInfo.loadLabel(context.packageManager).toString()

/** The ring's id an intent of this plugin carries. */
internal fun Intent.ringId(): UUID? = getStringExtra(Calls.EXTRA_ID)?.let(UUID::fromString)
