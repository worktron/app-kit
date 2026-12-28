package app.kit.calls

import java.util.UUID
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// What a ringing Android phone does and when, with no phone: the cases ios/Tests/main.swift holds the iPhone's rules to,
// with Android's own unlock. scripts/android-calls-e2e.ts runs them with Gradle before it starts the emulator.

private val a = UUID.fromString("00000000-0000-4000-8000-00000000000a")
private val b = UUID.fromString("00000000-0000-4000-8000-00000000000b")
private val site = readSite("https://app.example.com/start", debug = false)!!
private val data = mapOf(
    "call" to "c1", "name" to "Sam", "address" to "/call/c1", "ring" to "/api/ring/c1", "secret" to "s1",
    "missed" to """{"title":"Sam","body":"You missed a call."}""",
)
private val ring = readRing(data, site)!!
private val other = ring.copy(call = "c2")

class RingRulesTest {
    /** What the last of `events` makes the phone do. */
    private fun after(vararg events: RingEvent): List<RingAct> {
        val rules = RingRules()
        return events.map(rules::take).last()
    }

    private val pushed = RingEvent.Pushed(ring, a)
    private val answered = RingEvent.Answered(a)
    private val unlocked = RingEvent.Unlocked(a)
    private val taken = RingEvent.HeardOfAnswer(a, StillRinging.Yes)
    private val over = StillRinging.No(missed = true)
    private val dealtWith = StillRinging.No(missed = false)

    // The message.

    @Test fun aMessageRings() =
        assertEquals(listOf(RingAct.Show(a, ring), RingAct.StartTimer(a, RingTimer.Ring), RingAct.StartAsking(a, ring)), after(pushed))

    @Test fun aMessageThatCannotRingDoesNothing() = assertEquals(emptyList<RingAct>(), after(RingEvent.Pushed(null, a)))
    @Test fun theSameCallTwiceRingsOnce() = assertEquals(emptyList<RingAct>(), after(pushed, RingEvent.Pushed(ring, b)))
    @Test fun anotherCallMeanwhileIsMissed() = assertEquals(listOf(RingAct.LeaveMissed(other)), after(pushed, RingEvent.Pushed(other, b)))

    /** As ring.ts writes one, its characters Java refuses as codes (test/calls-firebase.test.ts). */
    @Test fun anAddressWithCodesRings() {
        val address = "/call/7%7Ca?options=%7B%22video%22:%5B1%5D%7D&off=50%25&name=%C3%A9%5E#a%7Cb%23c"
        assertEquals(address, readRing(data + ("address" to address), site)?.address)
    }

    // The end of a ring.

    @Test fun theCallerGivingUpIsAMissedCall() =
        assertEquals(listOf(RingAct.StopAsking, RingAct.End(a), RingAct.LeaveMissed(ring)), after(pushed, RingEvent.Heard(a, over)))

    @Test fun aCallDealtWithElsewhereIsNot() =
        assertEquals(listOf(RingAct.StopAsking, RingAct.End(a)), after(pushed, RingEvent.Heard(a, dealtWith)))

    @Test fun nobodyAnsweringIsAMissedCall() =
        assertEquals(listOf(RingAct.StopAsking, RingAct.End(a), RingAct.LeaveMissed(ring)), after(pushed, RingEvent.TimeUp(a, RingTimer.Ring)))

    @Test fun aCallThatStillRingsRingsOn() = assertEquals(emptyList<RingAct>(), after(pushed, RingEvent.Heard(a, StillRinging.Yes)))
    @Test fun aCallWithNoWordsLeavesNoNotification() {
        val quiet = ring.copy(missed = null)
        assertEquals(listOf(RingAct.StopAsking, RingAct.End(a), RingAct.LeaveMissed(quiet)), after(RingEvent.Pushed(quiet, a), RingEvent.Heard(a, over)))
    }

    @Test fun decliningTellsTheServerAndLeavesNoNotification() =
        assertEquals(listOf(RingAct.StopAsking, RingAct.End(a), RingAct.Tell(a, ring, Told.declined)), after(pushed, RingEvent.HungUp(a)))

    @Test fun nothingHappensToACallThatIsOver() {
        for (late in listOf(answered, RingEvent.HungUp(a), RingEvent.Heard(a, over), RingEvent.TimeUp(a, RingTimer.Ring), unlocked)) {
            assertEquals(emptyList<RingAct>(), after(pushed, RingEvent.HungUp(a), late))
        }
    }

    @Test fun oneCallsTimerDoesNotEndTheNext() =
        assertEquals(emptyList<RingAct>(), after(pushed, RingEvent.HungUp(a), RingEvent.Pushed(other, b), RingEvent.TimeUp(a, RingTimer.Ring)))

    // Answering.

    @Test fun answeringStopsTheRingTellsTheServerAndAsksForTheUnlock() = assertEquals(
        listOf(
            RingAct.StopAsking, RingAct.Quiet(a), RingAct.Tell(a, ring, Told.answered),
            RingAct.StartTimer(a, RingTimer.Open), RingAct.StartTimer(a, RingTimer.Accept), RingAct.AskUnlock(a),
        ),
        after(pushed, answered),
    )

    @Test fun answeringAgainOnlyAsksForTheUnlockAgain() = assertEquals(listOf(RingAct.AskUnlock(a)), after(pushed, answered, answered))
    @Test fun answeringAgainOnceUnlockedDoesNothing() = assertEquals(emptyList<RingAct>(), after(pushed, answered, unlocked, answered))
    @Test fun anUnlockBeforeAnAnswerOpensNothing() = assertEquals(emptyList<RingAct>(), after(pushed, unlocked))

    @Test fun thePageWaitsForTheUnlock() = assertEquals(emptyList<RingAct>(), after(pushed, answered, taken))
    @Test fun andForTheServer() = assertEquals(emptyList<RingAct>(), after(pushed, answered, unlocked))

    private val open = listOf(RingAct.Open("/call/c1"), RingAct.End(a))
    @Test fun thenItOpensInEitherOrder() {
        assertEquals(open, after(pushed, answered, taken, unlocked))
        assertEquals(open, after(pushed, answered, unlocked, taken))
    }

    @Test fun aServerThatSaysNothingIsNotWaitedForPastItsLimit() =
        assertEquals(open, after(pushed, answered, unlocked, RingEvent.TimeUp(a, RingTimer.Accept)))

    @Test fun thePageIsOpenedOnce() = assertEquals(emptyList<RingAct>(), after(pushed, answered, unlocked, taken, RingEvent.TimeUp(a, RingTimer.Accept)))

    @Test fun aCallTheCallerHadHungUpOpensNoPageAndIsMissed() =
        assertEquals(listOf(RingAct.End(a), RingAct.LeaveMissed(ring)), after(pushed, answered, RingEvent.HeardOfAnswer(a, over)))

    @Test fun aCallAnotherPhoneTookOpensNoPage() =
        assertEquals(listOf(RingAct.End(a)), after(pushed, answered, unlocked, RingEvent.HeardOfAnswer(a, dealtWith)))

    @Test fun aQuestionAskedBeforeTheAnswerNoLongerCounts() = assertEquals(emptyList<RingAct>(), after(pushed, answered, RingEvent.Heard(a, over)))
    @Test fun theRingsLimitEndsNoAnsweredCall() = assertEquals(emptyList<RingAct>(), after(pushed, answered, RingEvent.TimeUp(a, RingTimer.Ring)))

    @Test fun anAnswerNeverUnlockedIsDeclined() =
        assertEquals(listOf(RingAct.End(a), RingAct.Tell(a, ring, Told.declined)), after(pushed, answered, taken, RingEvent.TimeUp(a, RingTimer.Open)))

    @Test fun anUnlockedOneIsNot() = assertEquals(emptyList<RingAct>(), after(pushed, answered, unlocked, RingEvent.TimeUp(a, RingTimer.Open)))

    @Test fun hangingUpBeforeThePageOpensIsDeclined() =
        assertEquals(listOf(RingAct.StopAsking, RingAct.End(a), RingAct.Tell(a, ring, Told.declined)), after(pushed, answered, RingEvent.HungUp(a)))

    // Reading the message.

    @Test fun aRingIsReadWhole() =
        assertEquals(Ring("c1", "Sam", "/call/c1", "https://app.example.com/api/ring/c1", "s1", MissedWords("Sam", "You missed a call.")), ring)

    @Test fun aRingWithNoNameRings() = assertEquals("", readRing(data - "name", site)!!.name)
    @Test fun aRingWithUnreadableWordsHasNone() {
        for (missed in listOf("not JSON", "{}", """{"title":"Sam"}""", """{"title":1,"body":"b"}""")) assertNull(readRing(data + ("missed" to missed), site)!!.missed)
    }

    @Test fun aRingMissingAnythingElseCannotRing() {
        for (key in listOf("call", "address", "ring", "secret")) {
            assertNull(key, readRing(data - key, site))
            assertNull(key, readRing(data + (key to ""), site))
        }
        assertNull(readRing(data, null))
    }

    @Test fun onlyTheSitesOwnPathsAreAskedOrOpened() {
        for (path in listOf("https://elsewhere.example.com/x", "//elsewhere.example.com/x", "call/c1", "javascript:alert(1)", "/a b")) {
            assertNull(path, readRing(data + ("ring" to path), site))
            assertNull(path, readRing(data + ("address" to path), site))
        }
        assertEquals("https://app.example.com/call/c1?from=a#top", addressOnSite("/call/c1?from=a#top", site))
    }

    @Test fun aSiteIsHttpsOrHttpInADebugBuild() {
        assertNull(readSite("http://localhost:4000", debug = false))
        assertEquals("http://localhost:4000/api/ring/c1", addressOnSite("/api/ring/c1", readSite("http://localhost:4000", debug = true)!!))
        for (wrong in listOf(null, "", "not an address", "file:///x", "https://")) assertNull(wrong, readSite(wrong, debug = true))
    }

    // The server's words.

    @Test fun onlyTheServersOwnWordEndsARing() {
        assertEquals(StillRinging.Yes, readAnswer(200, """{"ringing":true,"missed":false}"""))
        assertEquals(over, readAnswer(200, """{"ringing":false,"missed":true}"""))
        assertEquals(dealtWith, readAnswer(200, """{"ringing":false,"missed":false}"""))
        assertEquals(over, readAnswer(200, """{"ringing":false}"""))
        assertEquals(over, readAnswer(404, null))
        assertEquals(StillRinging.Yes, readAnswer(null, null))
        for (status in listOf(302, 401, 429, 500, 503)) assertEquals(StillRinging.Yes, readAnswer(status, """{"ringing":false}"""))
        for (body in listOf("<html>", "{}", "")) assertEquals(StillRinging.Yes, readAnswer(200, body))
    }

    private fun json(text: String): Map<String, Any> = org.json.JSONObject(text).let { read -> read.keys().asSequence().associateWith(read::get) }

    @Test fun thePhoneSaysItsSecretItsOwnIdAndWhatThePersonDid() {
        val phone = UUID.fromString("AB000000-0000-4000-8000-0000000000CD")
        val asks = mapOf("secret" to "s1", "phone" to "ab000000-0000-4000-8000-0000000000cd")
        assertEquals(asks, json(ringBody(ring, phone)))
        assertEquals(asks + ("what" to "declined"), json(ringBody(ring, phone, Told.declined)))
    }

    @Test fun aWordNotHeardIsToldAgainLaterEachTime() {
        assertEquals(listOf(1, 2, 4, 8, null), (1..5).map { tellAgain(it, null) })
        assertEquals(8, tellAgain(4, 503))
        for (status in listOf(200, 404, 401)) assertNull(tellAgain(1, status))
    }

    @Test fun onlyTheLastWordIsToldAgain() {
        val words = LastWords()
        words.say(Told.answered, a)
        assertTrue(words.stands(Told.answered, a))
        words.say(Told.declined, a)
        assertFalse(words.stands(Told.answered, a))
        words.settle(Told.answered, a)
        assertTrue(words.stands(Told.declined, a))
        assertTrue(words.waiting)
        words.settle(Told.declined, a)
        assertFalse(words.waiting)
    }
}
