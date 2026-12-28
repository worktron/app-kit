package app.kit.calls

import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Firebase's messages, which start the app when it is closed. The server sends only calls (tauri/calls/server.ts). */
class CallMessages : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        if (message.priority != RemoteMessage.PRIORITY_HIGH) note("Android lowered the message's priority, so the ring can come late or stop early")
        Calls.from(this).pushed(message.data)
    }

    override fun onRegistered(installationId: String) = Registration.registered(installationId)
}

/**
 * What the server sends this phone's calls to: Firebase's installation id, once Firebase has registered it. (Firebase's
 * older registration token is deprecated, and may stop from September 2027.)
 */
internal object Registration {
    @Volatile private var id: String? = null
    private val given = CountDownLatch(1)

    /** Tells the page Firebase gave the phone an id, or another one. */
    var onChanged: () -> Unit = {}

    /** Firebase says this at each start and after each `register`, so only another id is news. */
    fun registered(installationId: String) {
        val news = id != installationId
        id = installationId
        given.countDown()
        if (!news) return
        note("Firebase gave this phone an id")
        onChanged()
    }

    /** The id, asking Firebase and waiting up to `seconds` for it when there is none yet. Not for the main thread. */
    fun wait(seconds: Long): String? {
        id?.let { return it }
        val failed = CountDownLatch(1)
        try {
            FirebaseMessaging.getInstance().register().addOnFailureListener { error ->
                note("Firebase did not register this phone: ${error.message}")
                failed.countDown()
            }
        } catch (error: RuntimeException) {
            // Firebase throws where the app has no values for it, or ones it cannot read.
            note("this app cannot use Firebase: ${error.message}")
            return null
        }
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds)
        while (System.nanoTime() < until && failed.count > 0) if (given.await(200, TimeUnit.MILLISECONDS)) break
        return id
    }
}
