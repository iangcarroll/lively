import UIKit
import XCTest

nonisolated final class PaywallTests: XCTestCase {
    @MainActor func testOfferingsAndCheckout() {
        for variant in ["A", "B", "C"] {
            let app = XCUIApplication()
            app.launchArguments = ["-LivelyDemo", "YES", "-LivelyPaywall", variant, "-AppleLanguages", "(en)"]
            app.launch()
            app.buttons["conversationMenu"].tap()
            app.buttons["conversationSettings"].tap()
            app.buttons.containing(.staticText, identifier: "Lively Pro").firstMatch.tap()

            let subscribe = app.buttons[variant == "A" ? "Subscribe" : "Start free trial"]
            XCTAssertTrue(subscribe.waitForExistence(timeout: 8))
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
        app.launchArguments = ["-LivelyDemo", "YES", "-LivelyLimit", "YES", "-LivelyPaywall", "C", "-AppleLanguages", "(en)"]
        app.launch()
        XCTAssertTrue(app.buttons["Start free trial"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["That's today's free time"].exists)
        attach(app, "Paywall-Limit")
    }

    @MainActor func testReturningCustomerWithoutTrial() {
        let app = XCUIApplication()
        app.launchArguments = ["-LivelyDemo", "YES", "-LivelyLimit", "YES", "-LivelyPaywall", "C", "-LivelyTrialUsed", "YES", "-AppleLanguages", "(en)"]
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
