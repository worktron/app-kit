package app.kit.calls

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import android.widget.TextView
import java.util.UUID

/**
 * The call's screen: over the lock screen when the phone is locked, and from the notification when it is not. It says
 * who calls, with Decline and Answer. Answer asks for the unlock, and the app's page opens after it. The screen shows
 * the caller's name and nothing else of the app, since anyone holding the phone can see it.
 */
internal class IncomingCallActivity : Activity(), CallScreen {
    override var id: UUID? = null
        private set

    private val keyguard get() = getSystemService(KeyguardManager::class.java)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.app_kit_call)
        findViewById<ImageView>(R.id.app_kit_call_app).setImageDrawable(applicationInfo.loadIcon(packageManager))
        // The word under each button takes the tap too.
        for (view in listOf(R.id.app_kit_call_decline, R.id.app_kit_call_decline_label)) findViewById<View>(view).setOnClickListener { decline() }
        for (view in listOf(R.id.app_kit_call_answer, R.id.app_kit_call_answer_label)) findViewById<View>(view).setOnClickListener { answer() }
        // Made again for a turned phone, it keeps the call and does not answer twice.
        show(intent, answer = savedInstanceState == null)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        show(intent, answer = true)
    }

    private fun show(intent: Intent, answer: Boolean) {
        val calls = Calls.from(this)
        val ring = intent.ringId()
        if (ring == null || !calls.holds(ring)) {
            note("the call's screen opened for a call that is over")
            calls.endLeftBehind()
            return close()
        }
        id = ring
        calls.screen = this
        findViewById<TextView>(R.id.app_kit_call_name).text = intent.getStringExtra(Calls.EXTRA_NAME)
        draw()
        if (answer && intent.action == ANSWER) answer()
    }

    /** What is true now: ringing, or answered and waiting for the unlock or the server. */
    private fun draw() {
        val answered = id?.let(Calls::answered) ?: false
        val locked = keyguard.isKeyguardLocked
        findViewById<TextView>(R.id.app_kit_call_says).setText(
            when {
                !answered -> R.string.app_kit_calls_incoming
                locked -> R.string.app_kit_calls_unlock
                else -> R.string.app_kit_calls_opening
            }
        )
        name(R.id.app_kit_call_answer, R.id.app_kit_call_answer_label, if (answered) R.string.app_kit_calls_unlock_button else R.string.app_kit_calls_answer)
        name(R.id.app_kit_call_decline, R.id.app_kit_call_decline_label, if (answered) R.string.app_kit_calls_hang_up else R.string.app_kit_calls_decline)
        findViewById<View>(R.id.app_kit_call_answer_side).visibility = if (answered && !locked) View.GONE else View.VISIBLE
    }

    /** One word for a button: written under it, and what a screen reader says for it. */
    private fun name(button: Int, label: Int, word: Int) {
        findViewById<TextView>(label).setText(word)
        findViewById<View>(button).contentDescription = getString(word)
    }

    private fun decline() {
        note("declined on the call's screen")
        id?.let { Calls.happened(RingEvent.HungUp(it)) }
    }

    private fun answer() {
        id?.let { Calls.happened(RingEvent.Answered(it)) }
        draw()
    }

    override fun askUnlock() {
        if (!keyguard.isKeyguardLocked) return unlocked()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            // Android 7 asks for the unlock by a window flag, and onResume sees it done.
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD)
            return
        }
        keyguard.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() = unlocked()
            override fun onDismissCancelled() = note("the unlock was put off")
            override fun onDismissError() = note("Android did not ask for the unlock")
        })
    }

    private fun unlocked() {
        val ring = id ?: return
        note("unlocked")
        Calls.happened(RingEvent.Unlocked(ring))
        if (!isFinishing) draw()
    }

    /** Unlocked some other way, as by a fingerprint while the screen waited. */
    override fun onResume() {
        super.onResume()
        val ring = id ?: return
        if (Calls.answered(ring) && !keyguard.isKeyguardLocked) unlocked()
    }

    override fun close() = finishAndRemoveTask()

    override fun onDestroy() {
        if (Calls.screen === this) Calls.screen = null
        val ring = id
        // Going back from an answered call hangs up; from one still ringing it leaves the notification to answer.
        if (isFinishing && ring != null && Calls.answered(ring)) {
            note("left the call's screen after answering")
            Calls.happened(RingEvent.HungUp(ring))
        }
        super.onDestroy()
    }

    companion object {
        const val SHOW = "app.kit.calls.SHOW"
        const val ANSWER = "app.kit.calls.ANSWER"
    }
}

/** A tap on a missed call's notification: the app's first page. It draws nothing. */
internal class OpenPageActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        note("a missed call's notification tapped")
        Calls.from(this).openPage(this, MISSED_ADDRESS)
        finish()
    }
}
