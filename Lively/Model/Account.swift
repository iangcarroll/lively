import AuthenticationServices
import Foundation
import Observation

/// Optional sign-in with Apple or an emailed code, through Lively's key broker
/// (`Server/key-broker/src/auth.ts` and `identity.ts`). A signed-in app sends its session token
/// with key requests and gets a per-account listening budget instead of the
/// per-install one.
///
/// The token and email are kept in the Keychain. Some accounts get Lively Pro
/// for free (`hasFreePro`); the broker sets that, and the app reads it back
/// at sign-in and at launch.
@Observable
final class Account {
    /// Nil when the build has no `LivelyKeyBrokerURL`.
    static let shared: Account? = SonioxKeyProvider.brokerURL.map { Account(brokerURL: $0) }

    private(set) var email: String?
    private(set) var token: String?
    private(set) var hasFreePro: Bool {
        didSet { UserDefaults.standard.set(hasFreePro, forKey: Self.freeProKey) }
    }

    var isSignedIn: Bool { email != nil }

    /// Sign in with Apple's Hide My Email gives the account a relay address,
    /// which means nothing to the person, so the app doesn't show it.
    static func hidesEmail(_ email: String) -> Bool {
        email.lowercased().hasSuffix("@privaterelay.appleid.com")
    }

    /// What to call the account: its email, unless Apple hides it.
    static func displayName(for email: String) -> String {
        hidesEmail(email) ? String(localized: "Apple Account") : email
    }

    private let brokerURL: URL
    private let session: URLSession

    private static let tokenAccount = "lively-session-token"
    private static let appleUserAccount = "lively-apple-user"
    private static let emailSignIn = "email-code"
    private static let emailAccount = "lively-account-email"
    private static let freeProKey = "LivelyAccountFreePro"

    private init(brokerURL: URL) {
        self.brokerURL = brokerURL
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 15
        session = URLSession(configuration: configuration)
        #if DEBUG
        // Keep allowance previews independent of a real account on the device.
        if UserDefaults.standard.bool(forKey: "LivelyDemo"),
           let state = UserDefaults.standard.string(forKey: "LivelyPreviewAccount") {
            email = state == "signed-in" ? "demo@privaterelay.appleid.com" : nil
            hasFreePro = false
            return
        }
        #endif
        let storedToken = Keychain.read(account: Self.tokenAccount)
        token = storedToken
        email = storedToken == nil ? nil : Keychain.read(account: Self.emailAccount)
        hasFreePro = storedToken != nil && UserDefaults.standard.bool(forKey: Self.freeProKey)
    }

    #if DEBUG
    /// Demo mode (`-LivelyDemo YES`) never reaches the broker: any email
    /// gets a code, the code is 123456, and Sign in with Apple skips Apple.
    var isDemo: Bool { UserDefaults.standard.bool(forKey: "LivelyDemo") }
    #endif

    /// Emails a 6-digit code to `email`.
    func sendCode(to email: String) async throws {
        #if DEBUG
        if isDemo {
            try await Task.sleep(for: .milliseconds(600))
            return
        }
        #endif
        _ = try await post("v1/auth/email/start", ["email": email], as: Empty.self)
    }

    func signIn(email: String, code: String) async throws {
        #if DEBUG
        if isDemo {
            try await Task.sleep(for: .milliseconds(600))
            guard code == "123456" else { throw AccountError(message: String(localized: "That code didn't work. Try again.")) }
            self.email = email
            return
        }
        #endif
        adopt(try await post("v1/auth/email/verify", ["email": email, "code": code], as: SignedIn.self))
    }

    /// Signs in with what Sign in with Apple returned. `nonce` is the value
    /// whose SHA-256 the request carried; `authorizationCode` lets the broker
    /// revoke the app's access if the account is deleted.
    func signInWithApple(identityToken: String, authorizationCode: String?, nonce: String, appleUser: String) async throws {
        #if DEBUG
        if isDemo {
            try await Task.sleep(for: .milliseconds(600))
            email = "demo@privaterelay.appleid.com"
            return
        }
        #endif
        var body = ["identity_token": identityToken, "nonce": nonce]
        if let authorizationCode { body["authorization_code"] = authorizationCode }
        adopt(try await post("v1/auth/apple", body, as: SignedIn.self), appleUser: appleUser)
    }

    private func adopt(_ body: SignedIn, appleUser: String? = nil) {
        Keychain.write(appleUser ?? Self.emailSignIn, account: Self.appleUserAccount)
        Keychain.write(body.token, account: Self.tokenAccount)
        Keychain.write(body.user.email, account: Self.emailAccount)
        token = body.token
        self.email = body.user.email
        setFreePro(body.user.free_pro ?? false)
    }

    func refreshAppleCredential() async {
        guard let initialToken = token, let subject = Keychain.read(account: Self.appleUserAccount), subject != Self.emailSignIn,
              let state = try? await ASAuthorizationAppleIDProvider().credentialState(forUserID: subject),
              token == initialToken else { return }
        if state == .revoked || state == .notFound { signOut() }
    }

    /// Rereads the account from the broker, which may have granted or taken
    /// away free Pro. Signs out if the session has ended.
    func refresh() async {
        guard let token else { return }
        #if DEBUG
        guard !isDemo else { return }
        #endif
        var request = URLRequest(url: brokerURL.appending(path: "v1/auth/me"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let needsAppleSubject = Keychain.read(account: Self.appleUserAccount) == nil
        if needsAppleSubject { request.setValue("1", forHTTPHeaderField: "X-Lively-Recover-Apple-Credential") }
        guard let (data, response) = try? await session.data(for: request),
              let http = response as? HTTPURLResponse else { return }
        if http.statusCode == 401 {
            tokenWasRejected(token)
        } else if self.token == token, http.statusCode == 200, let body = try? JSONDecoder().decode(Me.self, from: data) {
            setFreePro(body.user.free_pro ?? false)
            // Older sessions stored no login method. A linked account can also
            // sign in by email on a device that has never authorized Apple.
            if needsAppleSubject, let subject = body.apple_subject,
               let state = try? await ASAuthorizationAppleIDProvider().credentialState(forUserID: subject),
               self.token == token {
                if state == .authorized { Keychain.write(subject, account: Self.appleUserAccount) }
                if state == .revoked { signOut() }
            }
        }
    }

    /// Deletes the account on the broker, then signs out here.
    func deleteAccount() async throws {
        #if DEBUG
        if isDemo { forget(); return }
        #endif
        if let token {
            var request = URLRequest(url: brokerURL.appending(path: "v1/auth/delete"))
            request.httpMethod = "POST"
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
            // 401: the session, and so maybe the account, is already gone.
            guard http.statusCode == 200 || http.statusCode == 401 else {
                let message = (try? JSONDecoder().decode(BrokerError.self, from: data)).map { NSLocalizedString($0.message, tableName: "BrokerErrors", comment: "Broker error") }
                throw AccountError(message: message ?? String(localized: "Couldn't delete your account. Try again."))
            }
        }
        forget()
    }

    private func setFreePro(_ value: Bool) {
        guard value != hasFreePro else { return }
        hasFreePro = value
        SonioxKeyProvider.shared?.dropSpare()
    }

    func signOut() {
        if let token {
            var request = URLRequest(url: brokerURL.appending(path: "v1/auth/logout"))
            request.httpMethod = "POST"
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            Task { [session] in _ = try? await session.data(for: request) }
        }
        forget()
    }

    /// The broker no longer accepts the token, so sign out locally.
    func tokenWasRejected(_ rejected: String) {
        guard token == rejected else { return }
        forget()
    }

    private func forget() {
        Keychain.write(nil, account: Self.appleUserAccount)
        Keychain.write(nil, account: Self.tokenAccount)
        Keychain.write(nil, account: Self.emailAccount)
        token = nil
        email = nil
        setFreePro(false)
    }

    private func post<Response: Decodable>(_ path: String, _ body: [String: String], as: Response.Type) async throws -> Response {
        var request = URLRequest(url: brokerURL.appending(path: path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(body)
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard http.statusCode == 200 else {
            let message = (try? JSONDecoder().decode(BrokerError.self, from: data)).map { NSLocalizedString($0.message, tableName: "BrokerErrors", comment: "Broker error") }
            throw AccountError(message: message ?? String(localized: "Something went wrong. Try again."))
        }
        return try JSONDecoder().decode(Response.self, from: data)
    }

    struct AccountError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    private struct Empty: Decodable {}

    private struct User: Decodable {
        let email: String
        /// Missing from brokers older than Lively Pro.
        let free_pro: Bool?
    }

    private struct SignedIn: Decodable {
        let token: String
        let user: User
    }

    private struct Me: Decodable {
        let user: User
        let apple_subject: String?
    }

    private struct BrokerError: Decodable {
        let message: String
    }
}
