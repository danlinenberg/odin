import UserNotifications

/// Runs when a push with a sealed text arrives, before iOS shows it: puts the
/// sessions' titles in place of the count the push came with. A text it can't
/// open (a new key Odin hasn't heard of yet) leaves the count.
final class NotificationService: UNNotificationServiceExtension {
    override func didReceive(_ request: UNNotificationRequest,
                             withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent,
              let sealed = content.userInfo["sealed"] as? String,
              let text = SealKey.open(sealed)
        else { return contentHandler(request.content) }
        content.title = text.title
        content.body = text.body
        contentHandler(content)
    }
}
