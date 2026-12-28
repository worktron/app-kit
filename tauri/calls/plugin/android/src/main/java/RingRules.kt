package app.kit.calls

import java.net.URI
import java.util.UUID
import org.json.JSONException
import org.json.JSONObject

// What a ringing Android phone does and when, apart from Android itself, so its tests
// (src/test/java/RingRulesTest.kt) run on the Mac. `RingRules` is told what happened (a message came, the person
// answered, the server said the call is over) and answers with what to do, in order; Calls.kt does it. The iPhone's are
// ios/Sources/RingRules.swift, and the two say the same to the server. The names and seconds are tauri/calls/names.ts's.

/** How long the phone rings before it gives up (`RING_SECONDS`). */
internal const val RING_SECONDS = 45
/** How long an answered call waits for the phone to be unlocked (`OPEN_SECONDS`). */
internal const val OPEN_SECONDS = 30
/**
 * How long after the tap on Answer the page waits for the server to take the answer, which another phone may have given
 * first. The unlock usually takes longer, so a server that answers costs no wait.
 */
internal const val ACCEPT_SECONDS = 3
/** How often a ringing phone asks whether the call still rings (`ASK_SECONDS`), and how long one question may take. */
internal const val ASK_SECONDS = 1
internal const val ASK_LIMIT_SECONDS = 5

/** The page a missed call's notification opens (`MISSED_ADDRESS`). */
internal const val MISSED_ADDRESS = "/"

internal data class MissedWords(val title: String, val body: String)

/** One call's ring, as the message carries it (tauri/calls/ring.ts). */
internal data class Ring(
    val call: String,
    /** The caller, or empty when the message names none, and the phone then shows the app's name. */
    val name: String,
    /** The page an answer opens, a path on the shell's site. */
    val address: String,
    /** Where the phone asks about the ring: `ring` on the shell's site. */
    val asks: String,
    val secret: String,
    /** The words of a missed call's notification, or none when the message has none. */
    val missed: MissedWords?,
)

/** The shell's site, when it is one calls can use: https, or http in a debug build, whose page can be a dev server. */
internal fun readSite(site: String?, debug: Boolean): URI? {
    val address = parse(site ?: return null) ?: return null
    if (address.host.isNullOrEmpty()) return null
    return if (address.scheme == "https" || (debug && address.scheme == "http")) address else null
}

private fun parse(address: String): URI? = try {
    URI(address)
} catch (_: java.net.URISyntaxException) {
    null
}

/**
 * `path` read on `site`, or none when it is not a path there: it starts with one `/`, since `//host` is another site's
 * address, and lands on the site's own scheme, host and port.
 */
internal fun addressOnSite(path: String, site: URI): String? {
    if (!path.startsWith("/") || path.startsWith("//")) return null
    val address = site.resolve(parse(path) ?: return null)
    if (address.scheme != site.scheme || address.host != site.host || address.port != site.port) return null
    return address.toString()
}

/** The message's ring, or none when anything it rings with is missing or is not on the shell's site. */
internal fun readRing(data: Map<String, String>, site: URI?): Ring? {
    fun text(key: String): String? = data[key]?.takeIf { it.isNotEmpty() }
    if (site == null) return null
    val call = text("call") ?: return null
    val secret = text("secret") ?: return null
    val address = text("address")?.takeIf { addressOnSite(it, site) != null } ?: return null
    val asks = text("ring")?.let { addressOnSite(it, site) } ?: return null
    // Firebase carries only text, so the missed call's words come as JSON inside it.
    val words = readJson(text("missed"))
    val title = words?.opt("title") as? String
    val body = words?.opt("body") as? String
    return Ring(call, text("name") ?: "", address, asks, secret, if (title != null && body != null) MissedWords(title, body) else null)
}

private fun readJson(text: String?): JSONObject? = try {
    text?.let(::JSONObject)
} catch (_: JSONException) {
    null
}

/** What the phone tells the server about a ring (`TOLD`). Nothing here says `silenced`: Android cannot tell reliably. */
internal enum class Told { answered, declined }

/**
 * What the phone POSTs about a ring: `{ secret, phone }` to ask whether it still rings, with `what` to say what the
 * person did. `phone` is this phone's own id for this one ring: a person's phones share the message, and so its secret,
 * and a word repeated after a lost answer must not look like a second phone's.
 */
internal fun ringBody(ring: Ring, phone: UUID, told: Told? = null): String {
    val body = JSONObject().put("secret", ring.secret).put("phone", phone.toString())
    if (told != null) body.put("what", told.name)
    return body.toString()
}

internal sealed interface StillRinging {
    data object Yes : StillRinging
    /** The call is over. `missed` is false when the server says the person dealt with it elsewhere. */
    data class No(val missed: Boolean) : StillRinging
}

/**
 * The server's answer about a ring. Only its own word ends one: `{ ringing: false }` or a 404. No answer (`status` none),
 * an error or anything unreadable keeps ringing, since a weak network must not hang up on a caller.
 */
internal fun readAnswer(status: Int?, body: String?): StillRinging {
    if (status == 404) return StillRinging.No(missed = true)
    if (status != 200) return StillRinging.Yes
    val answer = readJson(body) ?: return StillRinging.Yes
    if (answer.opt("ringing") != false) return StillRinging.Yes
    return StillRinging.No(missed = answer.opt("missed") as? Boolean ?: true)
}

/** Whether the server heard a word: it answered, and not with a failure of its own. */
internal fun heard(status: Int?): Boolean = status != null && status < 500

/**
 * How many seconds to wait before telling the server again what the person did, or none when it has been told or is not
 * worth another try. `tries` is how many were made. The caller waits on this word, so it is tried for about 15 seconds.
 */
internal fun tellAgain(tries: Int, status: Int?): Int? = if (heard(status)) null else listOf(1, 2, 4, 8).getOrNull(tries - 1)

/**
 * The last word this phone has for the server about each call. A word that was not heard is told again only while it is
 * still the last: "answered" arriving after "declined" would show the caller a phone that has hung up as one that is there.
 */
internal class LastWords {
    private val words = mutableMapOf<UUID, Told>()

    /** Whether any word is still on its way. */
    val waiting: Boolean get() = words.isNotEmpty()

    fun say(told: Told, id: UUID) {
        words[id] = told
    }

    fun stands(told: Told, id: UUID): Boolean = words[id] == told

    /** The word was heard, or given up on. */
    fun settle(told: Told, id: UUID) {
        if (stands(told, id)) words.remove(id)
    }
}

internal enum class RingTimer(val seconds: Int) {
    /** Nobody answered. */
    Ring(RING_SECONDS),
    /** The phone was never unlocked after an answer. */
    Open(OPEN_SECONDS),
    /** The server never said whether it took the answer. */
    Accept(ACCEPT_SECONDS),
}

internal sealed interface RingEvent {
    /** A message came, `ring` none when it cannot ring. */
    data class Pushed(val ring: Ring?, val id: UUID) : RingEvent
    /** The server's answer to one question. */
    data class Heard(val id: UUID, val answer: StillRinging) : RingEvent
    /**
     * The server's answer to this phone's word that the person answered: over when the caller hung up first, or another
     * phone took the call.
     */
    data class HeardOfAnswer(val id: UUID, val answer: StillRinging) : RingEvent
    /** Answer was tapped, again when the unlock it asked for was dismissed. */
    data class Answered(val id: UUID) : RingEvent
    /** The person ended the call, before or after answering. */
    data class HungUp(val id: UUID) : RingEvent
    data class Unlocked(val id: UUID) : RingEvent
    data class TimeUp(val id: UUID, val timer: RingTimer) : RingEvent
}

internal sealed interface RingAct {
    /** Ring, with the call's screen over the lock screen. */
    data class Show(val id: UUID, val ring: Ring) : RingAct
    /** Stop the sound and the notification; the call's screen stays for the unlock. */
    data class Quiet(val id: UUID) : RingAct
    /** Ask for the unlock from the call's screen. */
    data class AskUnlock(val id: UUID) : RingAct
    /** Take the sound, the notification and the call's screen away. */
    data class End(val id: UUID) : RingAct
    data class StartAsking(val id: UUID, val ring: Ring) : RingAct
    data object StopAsking : RingAct
    data class StartTimer(val id: UUID, val timer: RingTimer) : RingAct
    data class Tell(val id: UUID, val ring: Ring, val told: Told) : RingAct
    data class LeaveMissed(val ring: Ring) : RingAct
    /** Give the page the call and bring the app forward. */
    data class Open(val address: String) : RingAct
}

/** The one call the phone holds, from its message until the page has it. */
internal class RingRules {
    private data class Held(
        val id: UUID,
        val ring: Ring,
        val answered: Boolean = false,
        val unlocked: Boolean = false,
        /** The server took this phone's answer, or did not say in time. */
        val accepted: Boolean = false,
    )

    private var held: Held? = null

    /** The call the phone holds, for the log. */
    val call: String? get() = held?.ring?.call

    fun holds(id: UUID): Boolean = held?.id == id

    /** Whether Answer has stopped the ringing of the call `id`, which waits for the unlock or the server. */
    fun answered(id: UUID): Boolean = held?.let { it.id == id && it.answered } ?: false

    /** What to do about `event`, in order. */
    fun take(event: RingEvent): List<RingAct> {
        if (event is RingEvent.Pushed) return pushed(event)
        return when (event) {
            is RingEvent.Pushed -> emptyList()
            is RingEvent.Heard -> about(event.id) { now ->
                if (event.answer !is StillRinging.No || now.answered) return@about emptyList()
                held = null
                listOf(RingAct.StopAsking, RingAct.End(now.id)) + missedIf(event.answer.missed, now.ring)
            }
            is RingEvent.HeardOfAnswer -> about(event.id) { now ->
                if (event.answer !is StillRinging.No) {
                    held = now.copy(accepted = true)
                    return@about handOver()
                }
                held = null
                listOf(RingAct.End(now.id)) + missedIf(event.answer.missed, now.ring)
            }
            is RingEvent.Answered -> about(event.id) { now ->
                if (now.unlocked) return@about emptyList()
                if (now.answered) return@about listOf(RingAct.AskUnlock(now.id))
                held = now.copy(answered = true)
                listOf(
                    RingAct.StopAsking, RingAct.Quiet(now.id), RingAct.Tell(now.id, now.ring, Told.answered),
                    RingAct.StartTimer(now.id, RingTimer.Open), RingAct.StartTimer(now.id, RingTimer.Accept), RingAct.AskUnlock(now.id),
                )
            }
            is RingEvent.HungUp -> about(event.id) { now ->
                held = null
                listOf(RingAct.StopAsking, RingAct.End(now.id), RingAct.Tell(now.id, now.ring, Told.declined))
            }
            is RingEvent.Unlocked -> about(event.id) { now ->
                if (!now.answered) return@about emptyList()
                held = now.copy(unlocked = true)
                handOver()
            }
            is RingEvent.TimeUp -> about(event.id) { now -> timeUp(now, event.timer) }
        }
    }

    private fun pushed(event: RingEvent.Pushed): List<RingAct> {
        val ring = event.ring ?: return emptyList()
        val now = held
        if (now == null) {
            held = Held(event.id, ring)
            return listOf(RingAct.Show(event.id, ring), RingAct.StartTimer(event.id, RingTimer.Ring), RingAct.StartAsking(event.id, ring))
        }
        // A second message for the same call says nothing new; another call while one is here is missed.
        return if (ring.call == now.ring.call) emptyList() else missedIf(true, ring)
    }

    private fun timeUp(now: Held, timer: RingTimer): List<RingAct> = when (timer) {
        RingTimer.Ring -> if (now.answered) emptyList() else {
            held = null
            listOf(RingAct.StopAsking, RingAct.End(now.id)) + missedIf(true, now.ring)
        }
        RingTimer.Open -> if (now.unlocked) emptyList() else {
            held = null
            listOf(RingAct.End(now.id), RingAct.Tell(now.id, now.ring, Told.declined))
        }
        RingTimer.Accept -> {
            held = now.copy(accepted = true)
            handOver()
        }
    }

    private inline fun about(id: UUID, act: (Held) -> List<RingAct>): List<RingAct> {
        val now = held
        return if (now == null || now.id != id) emptyList() else act(now)
    }

    private fun missedIf(missed: Boolean, ring: Ring): List<RingAct> = if (missed) listOf(RingAct.LeaveMissed(ring)) else emptyList()

    /** Gives the page the call once the phone is unlocked and the server has taken the answer. */
    private fun handOver(): List<RingAct> {
        val now = held ?: return emptyList()
        if (!now.answered || !now.unlocked || !now.accepted) return emptyList()
        held = null
        return listOf(RingAct.Open(now.ring.address), RingAct.End(now.id))
    }
}
