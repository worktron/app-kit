package app.kit.calls

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import kotlin.concurrent.thread
import org.json.JSONObject

@InvokeArg
class StartArgs {
    lateinit var site: String
}

@InvokeArg
class SettingArgs {
    lateinit var setting: String
}

/** How long the page's question for the phone's id waits for Firebase, as the iPhone's waits for Apple. */
private const val DEVICE_SECONDS = 10L

/** The event that tells an open page to take the address now (`ADDRESS_EVENT` in tauri/calls/names.ts). */
private const val ADDRESS_EVENT = "app-kit-call-address"
/** The event that tells an open page Firebase gave the phone an id (`DEVICE_EVENT`). */
private const val DEVICE_EVENT = "app-kit-ringing-device"

/**
 * The page's side of the ringing, through the plugin's Rust (src/android.rs). The ringing itself (Calls.kt) runs
 * without it, since a call can come while the app has no window.
 */
@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = CallsPlugin.NOTIFICATIONS)])
class CallsPlugin(private val activity: Activity) : Plugin(activity) {
    private val calls = Calls.from(activity)
    private var page: WebView? = null

    override fun load(webView: WebView) {
        page = webView
        calls.onAddress = { tellPage(ADDRESS_EVENT) }
        Registration.onChanged = { tellPage(DEVICE_EVENT) }
    }

    /** Android can make the activity again with a new web view, and Tauri tells a plugin only of the first. */
    override fun onResume(activity: AppCompatActivity) {
        page = webViewIn(activity.findViewById(android.R.id.content)) ?: page
    }

    private fun webViewIn(view: View?): WebView? = when (view) {
        is WebView -> view
        is ViewGroup -> (0 until view.childCount).firstNotNullOfOrNull { webViewIn(view.getChildAt(it)) }
        else -> null
    }

    /** The event carries nothing: the page asks for what it says is there, so nothing from a message is written into a script. */
    private fun tellPage(event: String) {
        activity.runOnUiThread { page?.evaluateJavascript("window.dispatchEvent(new Event('$event'))", null) }
    }

    /** From the shell's setup: the site a message that starts the app asks about its call. */
    @Command
    fun start(invoke: Invoke) {
        calls.keepSite(invoke.parseArgs(StartArgs::class.java).site)
        note("listening for calls")
        invoke.resolve()
    }

    @Command
    fun ringingDevice(invoke: Invoke) {
        if (calls.site() == null) return invoke.resolve(JSObject())
        thread(name = "app-kit-ringing-device") {
            invoke.resolve(JSObject().apply { Registration.wait(DEVICE_SECONDS)?.let { put("token", it) } })
        }
    }

    @Command
    fun takeAddress(invoke: Invoke) {
        activity.runOnUiThread {
            val address = calls.takeAddress()
            if (address != null) note("the page took $address")
            invoke.resolve(JSObject().apply { if (address != null) put("address", address) })
        }
    }

    /** Asks for Android 13's permission. Android stops asking after two refusals and answers from its settings. */
    @Command
    fun askForNotifications(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || calls.notificationsAllowed()) return answerNotifications(invoke)
        requestPermissionForAlias(NOTIFICATIONS, invoke, "answerNotifications")
    }

    @PermissionCallback
    fun answerNotifications(invoke: Invoke) = invoke.resolve(JSObject().apply { put("granted", calls.notificationsAllowed()) })

    @Command
    fun ringingPermissions(invoke: Invoke) = invoke.resolve(JSObject().apply {
        put("notifications", calls.notificationsAllowed())
        put("fullScreen", calls.fullScreenAllowed())
    })

    @Command
    fun openRingingSetting(invoke: Invoke) {
        val setting = invoke.parseArgs(SettingArgs::class.java).setting
        val open = if (setting == FULL_SCREEN && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${activity.packageName}"))
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}"))
        }
        activity.startActivity(open)
        note("opened Android's setting for $setting")
        invoke.resolve()
    }

    /** Rings for the server's message without Firebase, in a debug build alone: a released app rings only for Firebase's. */
    @Command
    fun ringSimulator(invoke: Invoke) {
        if (!calls.debuggable()) return invoke.reject("only a debug build rings without Firebase's message")
        val push: JSONObject = invoke.getArgs()
        calls.pushed(push.keys().asSequence().associateWith { push.optString(it) })
        invoke.resolve()
    }

    internal companion object {
        const val NOTIFICATIONS = "notifications"
        const val FULL_SCREEN = "fullScreen"
    }
}
