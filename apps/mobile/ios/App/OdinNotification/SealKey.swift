import CryptoKit
import Foundation
import Security

/// The key the text of this phone's notifications is encrypted with, so the
/// relay and Apple carry it unread (packages/odin-channel/src/seal.ts). The
/// app makes it once and sends it to Odin over the encrypted channel
/// (OdinWidgetPlugin.swift); the notification extension opens the text with
/// it. In a Keychain group only the two share, on this device only, readable
/// after the first unlock. In both targets.
enum SealKey {
    /// What a notification says once opened: pushText in main/lib/phone/push-send.ts.
    struct Text: Decodable {
        let title: String
        let body: String
    }

    /// A Keychain group, not the App Group: automatic signing with an App Store
    /// Connect key can't put a new extension in an App Group.
    private static var query: [String: Any]? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "OdinKeychainGroup") as? String else {
            return nil
        }
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "odin",
            kSecAttrAccount as String: "odin-notification-key",
            kSecAttrAccessGroup as String: group,
        ]
    }

    private static func load() -> Data? {
        guard var search = query else { return nil }
        search[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(search as CFDictionary, &item) == errSecSuccess else { return nil }
        return item as? Data
    }

    /// The key for Odin, made on first use; nil when the Keychain refuses, and
    /// the notifications then say only how many sessions wait.
    static func forOdin() -> String? {
        if let key = load() { return key.base64EncodedString() }
        guard var item = query else { return nil }
        let key = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        item[kSecValueData as String] = key
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { return nil }
        return key.base64EncodedString()
    }

    static func open(_ sealed: String) -> Text? {
        guard let key = load() else { return nil }
        return open(sealed, key: key)
    }

    static func open(_ sealed: String, key: Data) -> Text? {
        guard let data = Data(base64Encoded: sealed),
              let box = try? ChaChaPoly.SealedBox(combined: data),
              let text = try? ChaChaPoly.open(box, using: SymmetricKey(data: key))
        else { return nil }
        return try? JSONDecoder().decode(Text.self, from: text)
    }
}
