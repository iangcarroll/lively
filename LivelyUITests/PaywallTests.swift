import UIKit
import XCTest

nonisolated final class PaywallTests: XCTestCase {
    @MainActor func testOfferingsAndCheckout() {
        for variant in ["A", "B", "C"] {
            let app = XCUIApplication()
            app.launchArguments = ["-LivelyDemo", "YES", "-LivelyPreviewAccount", "signed-out", "-LivelyPaywall", variant, "-AppleLanguages", "(en)"]
            app.launch()
            app.buttons["conversationMenu"].tap()
            app.buttons["conversationSettings"].tap()
            app.buttons.containing(.staticText, identifier: "Lively Pro").firstMatch.tap()

            let subscribe = app.buttons[variant == "A" ? "Subscribe" : "Start free trial"]
            XCTAssertTrue(subscribe.waitForExistence(timeout: 8))
            assertAllowance(app, minutes: 5)
            attach(app, "Paywall-" + variant)
            let shorter = variant == "C" ? "Weekly" : "Monthly"
            app.buttons.containing(NSPredicate(format: "label CONTAINS %@", shorter)).firstMatch.tap()
            XCTAssertTrue(app.buttons["Subscribe"].isHittable)
            XCTAssertFalse(app.staticTexts["First 7 days free."].exists)
            attach(app, "Paywall-" + variant + "-alternate")
            app.buttons["Subscribe"].tap()
            XCTAssertTrue(app.staticTexts["You have Lively Pro"].waitForExistence(timeout: 5))
            app.terminate()
        }
    }

    @MainActor func testTrialAtDailyLimit() {
        let app = XCUIApplication()
        app.launchArguments = ["-LivelyDemo", "YES", "-LivelyPreviewAccount", "signed-out", "-LivelyLimit", "YES", "-LivelyPaywall", "C", "-AppleLanguages", "(en)"]
        app.launch()
        XCTAssertTrue(app.buttons["Start free trial"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["That's today's free time"].exists)
        assertAllowance(app, minutes: 5)
        attach(app, "Paywall-Limit")
        let signIn = app.buttons["Sign in for more free time"]
        XCTAssertTrue(signIn.isHittable)
        signIn.tap()
        XCTAssertTrue(app.textFields["Email"].waitForExistence(timeout: 5))
        attach(app, "Allowance-Account")
    }

    @MainActor func testAllowanceFromSettings() {
        let app = XCUIApplication()
        app.launchArguments = ["-LivelyDemo", "YES", "-LivelyPreviewAccount", "signed-out", "-AppleLanguages", "(en)"]
        app.launch()
        app.buttons["conversationMenu"].tap()
        app.buttons["conversationSettings"].tap()
        let account = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Sign in to Lively")).firstMatch
        XCTAssertTrue(account.waitForExistence(timeout: 5))
        attach(app, "Allowance-Settings")
        account.tap()
        XCTAssertTrue(app.textFields["Email"].waitForExistence(timeout: 5))
        app.terminate()
        app.launchArguments = ["-LivelyDemo", "YES", "-LivelyPreviewAccount", "signed-in", "-AppleLanguages", "(en)"]
        app.launch()
        app.buttons["conversationMenu"].tap()
        app.buttons["conversationSettings"].tap()
        app.buttons.containing(.staticText, identifier: "Account").firstMatch.tap()
        XCTAssertTrue(app.staticTexts["You're signed in"].waitForExistence(timeout: 5))
        attach(app, "Allowance-Signed-In")
        app.terminate()
        app.launchArguments += ["-LivelyLimit", "YES", "-LivelyPaywall", "C"]
        app.launch()
        XCTAssertTrue(app.staticTexts["That's today's free time"].waitForExistence(timeout: 6))
        XCTAssertFalse(app.buttons["Sign in for more free time"].exists)
        assertAllowance(app, minutes: 30)
        attach(app, "Allowance-Signed-In-Limit")
    }

    @MainActor func testSignedInSettingsAndAssignedLimit() {
        let app = XCUIApplication()
        app.launchArguments = ["-LivelyDemo", "YES", "-LivelyPreviewAccount", "signed-in", "-LivelyPaywall", "C", "-AppleLanguages", "(en)"]
        app.launch()
        app.buttons["conversationMenu"].tap()
        app.buttons["conversationSettings"].tap()
        app.buttons.containing(.staticText, identifier: "Lively Pro").firstMatch.tap()
        assertAllowance(app, minutes: 30)
        attach(app, "Paywall-Signed-In")
        app.terminate()

        let assignedMinutes = 3
        app.launchArguments = ["-LivelyDemo", "YES", "-LivelyPreviewAccount", "signed-out", "-LivelyLimit", "YES", "-LivelyPaywall", "C",
                               "-LivelyPreviewFreeMinutes", String(assignedMinutes), "-AppleLanguages", "(en)"]
        app.launch()
        assertAllowance(app, minutes: assignedMinutes)
        attach(app, "Paywall-Assigned-Limit")
    }

    @MainActor private func assertAllowance(_ app: XCUIApplication, minutes: Int) {
        let expected = "Lively Cloud includes \(minutes) min of free live translation per day."
        XCTAssertTrue(app.staticTexts[expected].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "min of free live translation")).count, 1)
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "min signed out")).firstMatch.exists)
    }

    @MainActor func testAssignedAllowanceInOnboarding() {
        let app = XCUIApplication()
        let minutes = 3
        app.launchArguments = ["-LivelyDemo", "YES", "-LivelyOnboarding", "YES", "-LivelyPreviewAccount", "signed-out",
                               "-LivelyPreviewFreeMinutes", String(minutes), "-AppleLanguages", "(en)"]
        app.launch()
        let next = app.buttons["onboardingNext"]
        XCTAssertTrue(next.waitForExistence(timeout: 8))
        next.tap()
        XCTAssertTrue(app.switches["onlineTranslationToggle"].waitForExistence(timeout: 5))
        next.tap()
        XCTAssertTrue(app.switches["onlineTranslationToggle"].waitForNonExistence(timeout: 5))
        next.tap()
        XCTAssertTrue(app.buttons["onboardingSkip"].waitForExistence(timeout: 5))
        let allowance = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "\(minutes) min of free time a day")).firstMatch
        XCTAssertTrue(allowance.exists)
        attach(app, "Allowance-Onboarding-Test")
    }

    @MainActor func testReturningCustomerWithoutTrial() {
        let app = XCUIApplication()
        app.launchArguments = ["-LivelyDemo", "YES", "-LivelyPreviewAccount", "signed-out", "-LivelyLimit", "YES", "-LivelyPaywall", "C", "-LivelyTrialUsed", "YES", "-AppleLanguages", "(en)"]
        app.launch()
        XCTAssertTrue(app.buttons["Subscribe"].waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["Start free trial"].exists)
        attach(app, "Paywall-Trial-Used")
    }

    @MainActor private func attach(_ app: XCUIApplication, _ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
