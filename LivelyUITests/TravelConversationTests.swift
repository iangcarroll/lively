import XCTest

nonisolated final class TravelConversationTests: XCTestCase {
    @MainActor func testKyotoConversationShowsThePlatformAndReplyInJapaneseAndEnglish() {
        checkConversation(destination: "kyoto", locale: "ja", second: "ja", question: "何番ホーム", reply: "Platform three")
    }

    @MainActor func testTaipeiConversationShowsTheTicketQuestionAndReplyInChineseAndEnglish() {
        checkConversation(destination: "taipei", locale: "zh-Hant", second: "zh", question: "我可以在這裡買票嗎", reply: "the ticket machine is on your right")
    }

    @MainActor private func checkConversation(destination: String, locale: String, second: String, question: String, reply: String) {
        let app = XCUIApplication()
        app.launchArguments = [
            "-LivelyDemo", "YES", "-LivelyDemoAutoPlay", "YES", "-LivelyDemoDestination", destination,
            // Pass a property-list Boolean so this scripted online flow is independent of saved settings.
            "-allowsOnlineProcessing", "<true/>", "-phoneShowsTranscript", "YES",
            "-firstLanguage", "en", "-secondLanguage", second,
            "-AppleLanguages", "(\(locale))", "-chineseScript", "traditional",
        ]
        app.launch()
        for text in [question, reply] {
            let translation = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
            XCTAssertTrue(translation.waitForExistence(timeout: 20), "Missing translated turn in the \(destination) conversation")
        }
    }
}
