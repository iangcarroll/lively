package sh.ian.lively

import android.content.Context
import android.content.Intent
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import org.junit.Assert.assertFalse
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import sh.ian.lively.model.ConversationMode
import sh.ian.lively.model.Language
import sh.ian.lively.support.DebugFlags

/**
 * Drives the real app in demo mode, which needs no network or keys: the
 * scripted conversation runs through the real turn and translation logic.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class LivelyUiTest {
    @get:Rule val compose = createEmptyComposeRule()
    private var scenario: ActivityScenario<MainActivity>? = null
    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Before fun reset() {
        context.getSharedPreferences("lively", Context.MODE_PRIVATE).edit().clear().commit()
        DebugFlags.paywall = null
        DebugFlags.demo = false
        DebugFlags.demoAutoPlay = false
        DebugFlags.forceOnboarding = false
        DebugFlags.limit = false
        // Settings outlive each test's activity. Tests start from a chosen
        // pair, as before automatic conversations, and say when they want otherwise.
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            settings.conversationMode = ConversationMode.AUTOMATIC
            settings.speechListenerLanguage = Language.ENGLISH
            settings.conversationMode = ConversationMode.PAIR
        }
    }

    private val settings get() = (context as LivelyApp).graph.settings

    private fun setConversationMode(mode: ConversationMode) =
        InstrumentationRegistry.getInstrumentation().runOnMainSync { settings.conversationMode = mode }

    /** As on an install that has been through the welcome tour and answered the location card. */
    private fun finishWelcomeTour() {
        context.getSharedPreferences("lively", Context.MODE_PRIVATE).edit()
            .putBoolean("onboardingDone", true).putBoolean("locationOfferDone", true).commit()
    }

    @After fun close() {
        scenario?.close()
    }

    private fun launch(vararg flags: String) {
        val intent = Intent(context, MainActivity::class.java)
        flags.forEach { intent.putExtra(it, true) }
        scenario = ActivityScenario.launch(intent)
    }

    private fun waitForText(text: String, timeout: Long = 15_000) =
        compose.waitUntilAtLeastOneExists(hasText(text, substring = true), timeout)

    @Test fun onboardingLeadsToTheConversation() {
        // Uses the installed app's resources so this same flow can run under any system language.
        fun checkText(id: Int) {
            val label = context.getString(id)
            waitForText(label)
            val node = compose.onNode(hasText(label) and
                SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult), useUnmergedTree = true)
            node.assertIsDisplayed()
            node.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { getLayout ->
                val results = mutableListOf<TextLayoutResult>()
                check(getLayout(results) && results.isNotEmpty())
                results.forEach { layout ->
                    // Compose may shape the paragraph at the maximum width and then wrap its
                    // Text node around the glyphs. Measure the painted lines, not that unused width.
                    val clippedLine = (0 until layout.lineCount).any { line ->
                        layout.isLineEllipsized(line) ||
                            layout.getLineRight(line) - layout.getLineLeft(line) > layout.size.width + 1
                    }
                    assertFalse("Clipped '$label' at ${layout.size}", clippedLine ||
                        layout.multiParagraph.didExceedMaxLines || layout.multiParagraph.height > layout.size.height + 1)
                }
            }
        }
        fun tap(id: Int) {
            checkText(id)
            compose.onNodeWithText(context.getString(id)).performClick()
        }

        launch()
        tap(R.string.get_started)
        checkText(R.string.lay_it_flat_between_you)
        checkText(R.string.onboarding_table_body)
        tap(R.string.action_continue)
        checkText(R.string.pick_your_languages)
        val swap = compose.onNodeWithContentDescription(context.getString(R.string.swap_languages))
        swap.performClick()
        swap.performClick()
        tap(R.string.action_continue)
        checkText(R.string.sign_in_to_lively)
        tap(R.string.not_now)
        compose.waitUntilAtLeastOneExists(hasContentDescription(context.getString(R.string.start_listening)), 10_000)
        // The reader's guidance stays in the chosen conversation language.
        compose.onNodeWithText("Tap the mic to start").assertExists()
    }

    @Test fun demoConversationIsTranslatedFaceToFace() {
        launch("LivelyDemo", "LivelyDemoAutoPlay")
        // The last line of the script, translated into Chinese for the far half.
        waitForText("太好了，非常感谢你的帮助。", timeout = 60_000)
        compose.onAllNodesWithText("Perfect, thank you so much for your help.", substring = true)[0].assertExists()
        compose.onNodeWithContentDescription("Stop listening").performClick()
        compose.waitUntilAtLeastOneExists(hasContentDescription("Start listening"), 5_000)
    }

    @Test fun transcriptViewAndClear() {
        launch("LivelyDemo", "LivelyDemoAutoPlay")
        waitForText("Hi! Is this the right place", timeout = 30_000)
        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Transcript view").performClick()
        compose.waitUntilAtLeastOneExists(hasContentDescription("Clear conversation"), 5_000)
        compose.waitUntilAtLeastOneExists(hasContentDescription("Spoken in English"), 10_000)
        compose.onNodeWithContentDescription("Stop listening").performClick()
        compose.onNodeWithContentDescription("Clear conversation").performClick()
        waitForText("Tap the mic to start")
        compose.onNodeWithContentDescription("Face-to-face mode").performClick()
        // Back in face-to-face, which has no button for itself.
        compose.waitUntilDoesNotExist(hasContentDescription("Face-to-face mode"), 5_000)
    }

    @Test fun addressOpensFromBothLayouts() {
        launch("LivelyDemo")
        compose.waitUntilAtLeastOneExists(hasContentDescription(context.getString(R.string.more)), 10_000)
        compose.onNodeWithContentDescription(context.getString(R.string.more)).performClick()
        compose.onNodeWithText(context.getString(R.string.address)).performClick()
        compose.waitUntilAtLeastOneExists(hasTestTag("address-query"), 5_000)
        compose.onNodeWithContentDescription(context.getString(R.string.back)).performClick()
        compose.waitUntilAtLeastOneExists(hasContentDescription(context.getString(R.string.more)), 5_000)
        compose.onNodeWithContentDescription(context.getString(R.string.more)).performClick()
        compose.onNodeWithText(context.getString(R.string.transcript_view)).performClick()
        compose.waitUntilAtLeastOneExists(hasContentDescription(context.getString(R.string.face_to_face_mode)), 5_000)
        compose.onNodeWithContentDescription(context.getString(R.string.more)).performClick()
        compose.onNodeWithText(context.getString(R.string.address)).performClick()
        compose.waitUntilAtLeastOneExists(hasTestTag("address-query"), 5_000)
    }

    @Test fun settingsPickALanguage() {
        launch("LivelyDemo")
        compose.waitUntilAtLeastOneExists(hasContentDescription(context.getString(R.string.more)), 10_000)
        compose.onNodeWithContentDescription(context.getString(R.string.more)).performClick()
        compose.onNodeWithText(context.getString(R.string.settings)).performClick()
        waitForText(context.getString(R.string.second_language))
        compose.onNodeWithText(context.getString(R.string.second_language)).performClick()
        waitForText(context.getString(R.string.search_languages))
        compose.onNodeWithText(context.getString(R.string.search_languages)).performTextInput("japan")
        waitForText("日本語")
        compose.onNodeWithText("日本語").performClick()
        // Back in Settings; Chinese script goes away with Chinese.
        waitForText(context.getString(R.string.first_language))
        compose.onNodeWithText(context.getString(R.string.chinese_script)).assertDoesNotExist()
        compose.onNodeWithText("日本語").assertExists()
        // Swap by picking the other side's language.
        compose.onNodeWithText(context.getString(R.string.first_language)).performClick()
        waitForText(context.getString(R.string.swap))
        // The other language also appears alphabetically below the pinned pair.
        compose.onAllNodesWithText(context.getString(R.string.swap))[0].performClick()
        waitForText(context.getString(R.string.first_language))
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        val prefs = context.getSharedPreferences("lively", Context.MODE_PRIVATE)
        assert(prefs.getString("firstLanguage", null) == "ja") { "first language should now be Japanese" }
        assert(prefs.getString("secondLanguage", null) == "en")
        prefs.edit().remove("firstLanguage").remove("secondLanguage").commit()
    }

    @Test fun demoSignIn() {
        launch("LivelyDemo")
        compose.waitUntilAtLeastOneExists(hasContentDescription("More"), 10_000)
        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Settings").performClick()
        waitForText("Sign in to Lively")
        compose.onNodeWithText("Sign in to Lively").performClick()
        compose.waitUntilAtLeastOneExists(hasContentDescription("Email"), 5_000)
        compose.onNodeWithContentDescription("Email").performTextInput("test@example.com")
        compose.onNodeWithText("Email me a code").performClick()
        waitForText("Enter the code we emailed to")
        compose.onNodeWithContentDescription("6-digit code").performTextInput("123456")
        waitForText("You're signed in")
        compose.onNodeWithText(context.getString(R.string.get_10_hours_a_day)).performClick()
        val allowance = context.getString(R.string.paywall_free_cloud_minutes, 30)
        waitForText(allowance)
        compose.onNodeWithText(allowance).assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.paywall_free_cloud_minutes, 5)).assertDoesNotExist()
        compose.onNodeWithContentDescription("Back").performClick()
        compose.onNodeWithText("Sign out").performClick()
        compose.onAllNodesWithText("Sign out")[1].performClick()
        waitForText("Sign in to Lively")
    }

    @Test fun tourBackButtonReturnsToThePreviousPage() {
        launch()
        waitForText("Get started")
        compose.onNodeWithContentDescription("Back").assertDoesNotExist()
        compose.onNodeWithText("Get started").performClick()
        waitForText("Continue")
        compose.onNodeWithText("Continue").performClick()
        waitForText("Pick your languages")
        compose.onNodeWithContentDescription("Back").performClick()
        // Still past the first page, whose button says "Get started".
        compose.waitUntilAtLeastOneExists(hasContentDescription("Page 2 of 4"), 5_000)
        compose.onNodeWithText("Continue").assertExists()
        compose.onNodeWithContentDescription("Back").performClick()
        waitForText("Get started")
        compose.waitUntilDoesNotExist(hasContentDescription("Back"), 5_000)
    }

    @Test fun proScreenOffersYearlyFirst() {
        launch("LivelyDemo")
        compose.waitUntilAtLeastOneExists(hasContentDescription(context.getString(R.string.more)), 10_000)
        compose.onNodeWithContentDescription(context.getString(R.string.more)).performClick()
        compose.onNodeWithText(context.getString(R.string.settings)).performClick()
        waitForText(context.getString(R.string.upgrade))
        compose.onNodeWithText(context.getString(R.string.upgrade)).performClick()
        assertSignedOutPaywallAllowance()
        // Both plans and Subscribe are on screen without scrolling.
        waitForText(context.getString(R.string.yearly))
        compose.onNodeWithText(context.getString(R.string.yearly)).assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.monthly)).assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.save_value, 33)).assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.subscribe)).assertIsDisplayed()
        compose.onNodeWithTag("plan-year").assertIsSelected()
        compose.onNodeWithTag("plan-month").assertIsNotSelected()
        compose.onNodeWithText(context.getString(R.string.restore_purchases)).assertIsDisplayed()
    }

    @Test fun annualTrialChangesToPaidWeeklyCheckout() {
        DebugFlags.paywall = "C"
        launch("LivelyDemo", "LivelyLimit")
        waitForText(context.getString(R.string.start_free_trial))
        compose.onNodeWithTag("plan-year").assertIsSelected()
        compose.onNodeWithTag("plan-week").performClick().assertIsSelected()
        compose.onNodeWithText(context.getString(R.string.start_free_trial)).assertDoesNotExist()
        compose.onNodeWithText(context.getString(R.string.subscribe)).performClick()
        waitForText(context.getString(R.string.you_have_lively_pro))
    }

    @Test fun freeLimitOpensLivelyPro() {
        launch("LivelyDemo", "LivelyLimit")
        waitForText("That's today's free time")
        compose.onNodeWithText("Today's free translation time is used up.").assertDoesNotExist()
        assertSignedOutPaywallAllowance()
        compose.onNodeWithText("Get Lively Pro").assertDoesNotExist()
        compose.onNodeWithText("Sign in for more free time").assertIsDisplayed()
        compose.onNodeWithTag("plan-year").assertIsSelected()
        // Going back leaves no alert behind, and doesn't open it again.
        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitUntilAtLeastOneExists(hasContentDescription("Start listening"), 5_000)
        compose.waitUntilDoesNotExist(hasText("That's today's free time"), 5_000)
        compose.onNodeWithText("Today's free translation time is used up.").assertDoesNotExist()
    }

    private fun assertSignedOutPaywallAllowance() {
        compose.onNodeWithText(context.getString(R.string.paywall_free_cloud_minutes, 5)).assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.paywall_free_cloud_minutes, 30)).assertDoesNotExist()
        compose.onNodeWithText(context.getString(R.string.free_time_comparison, 5, 30)).assertDoesNotExist()
    }

    @Test fun languagesSheetOpensFromTheFaceToFaceTag() {
        launch("LivelyDemo")
        compose.waitUntilAtLeastOneExists(hasContentDescription("Change languages"), 10_000)
        // One tag per half; the second is the near reader's.
        compose.onAllNodesWithContentDescription("Change languages")[1].performClick()
        waitForText("You speak")
        compose.onNodeWithText("They speak", substring = true).assertExists()
        compose.onNodeWithText("Changing a language starts a new conversation.").assertExists()
    }

    @Test fun onboardingOffersAutomaticLanguages() {
        setConversationMode(ConversationMode.AUTOMATIC)
        launch()
        waitForText("Get started")
        compose.onNodeWithText("Get started").performClick()
        waitForText("Lay it flat between you")
        compose.onNodeWithText("Continue").performClick()
        waitForText("Choose your language")
        compose.onNodeWithText("Detected when they speak", substring = true).assertExists()
        // Swapping and location are for a pair.
        compose.onNodeWithContentDescription("Swap languages").assertDoesNotExist()
        compose.onNodeWithText("Use my location").assertDoesNotExist()
    }

    @Test fun settingsConversationPickerSwitchesTheLanguageRows() {
        finishWelcomeTour()
        launch()
        compose.waitUntilAtLeastOneExists(hasContentDescription("More"), 10_000)
        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Settings").performClick()
        waitForText("First language")
        compose.onNodeWithText("Second language").assertExists()
        compose.onNodeWithText("Set from location").assertExists()
        compose.onNodeWithText("Conversation").performClick()
        compose.onNodeWithText("Automatic").performClick()
        waitForText("Your language")
        compose.onNodeWithText("Other language").assertExists()
        compose.onNodeWithText("First language").assertDoesNotExist()
        compose.onNodeWithText("Second language").assertDoesNotExist()
        // Location chooses a pair.
        compose.onNodeWithText("Set from location").assertDoesNotExist()
        // The reader's own language is any language, not one of a pair.
        compose.onNodeWithText("Your language").performClick()
        waitForText("Search languages")
        compose.onNodeWithText("Search languages").performTextInput("japan")
        waitForText("日本語")
        compose.onNodeWithText("日本語").performClick()
        waitForText("Other language")
        compose.onNodeWithText("日本語").assertExists()
        compose.onNodeWithText("Conversation").performClick()
        compose.onNodeWithText("Choose a pair").performClick()
        waitForText("First language")
        compose.onNodeWithText("Second language").assertExists()
        compose.onNodeWithText("Your language").assertDoesNotExist()
        compose.onNodeWithText("Set from location").assertExists()
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        val prefs = context.getSharedPreferences("lively", Context.MODE_PRIVATE)
        assert(prefs.getString("conversationMode", null) == "pair") { "the mode should be saved" }
        assert(prefs.getString("speechListenerLanguage", null) == "ja") { "the reader's language should be saved" }
    }

    @Test fun languagesSheetInAutomaticMode() {
        setConversationMode(ConversationMode.AUTOMATIC)
        finishWelcomeTour()
        launch()
        compose.waitUntilAtLeastOneExists(hasContentDescription("Change languages"), 10_000)
        // One tag per half; the second is the near reader's.
        compose.onAllNodesWithContentDescription("Change languages")[1].performClick()
        waitForText("Detected when they speak")
        compose.onNodeWithText("Your language", substring = true).assertExists()
        compose.onNodeWithText("You speak", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Changing a language starts a new conversation.").assertExists()
        compose.onNode(hasText("Automatic") and isSelectable()).assertIsSelected()
        compose.onNodeWithText("Choose a pair").performClick()
        waitForText("You speak")
        compose.onNodeWithText("They speak", substring = true).assertExists()
        compose.onNodeWithText("Detected when they speak", substring = true).assertDoesNotExist()
        compose.onNode(hasText("Automatic") and isSelectable()).performClick()
        waitForText("Detected when they speak")
    }
}
