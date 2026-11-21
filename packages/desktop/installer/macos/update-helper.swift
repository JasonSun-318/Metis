import AppKit
import Foundation

struct UpdateError: LocalizedError {
    let detail: String

    init(_ detail: String) {
        self.detail = detail
    }

    var errorDescription: String? { detail }
}

func run(_ executable: String, _ arguments: [String]) throws {
    let child = Process()
    child.executableURL = URL(fileURLWithPath: executable)
    child.arguments = arguments
    try child.run()
    child.waitUntilExit()
    guard child.terminationStatus == 0 else {
        throw UpdateError("\(executable) failed with status \(child.terminationStatus).")
    }
}

func waitForExit(_ pid: pid_t) throws {
    let deadline = ProcessInfo.processInfo.systemUptime + 60
    while kill(pid, 0) == 0 {
        guard ProcessInfo.processInfo.systemUptime < deadline else {
            throw UpdateError("Metis did not finish closing.")
        }
        Thread.sleep(forTimeInterval: 0.1)
    }
    guard errno == ESRCH else {
        throw UpdateError("Could not confirm that Metis closed.")
    }
}

@MainActor
func launch(_ application: URL) async throws {
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.arguments = Array(CommandLine.arguments.dropFirst(5))
    configuration.environment = ProcessInfo.processInfo.environment
    configuration.createsNewApplicationInstance = true
    _ = try await NSWorkspace.shared.openApplication(at: application, configuration: configuration)
}

@MainActor
func install(_ diskImage: URL, at installed: URL, version: String) async throws {
    let files = FileManager.default
    let bundleID = "ai.metis.desktop"
    guard Bundle(url: installed)?.bundleIdentifier == bundleID else {
        throw UpdateError("The installation location does not contain Metis.")
    }
    let staging = try files.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: installed, create: true)
    defer { try? files.removeItem(at: staging) }

    let mount = staging.appendingPathComponent("image", isDirectory: true)
    try files.createDirectory(at: mount, withIntermediateDirectories: false)
    let candidate = staging.appendingPathComponent("Metis.app", isDirectory: true)
    try run("/usr/bin/hdiutil", ["attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount.path, diskImage.path])
    do {
        defer {
            do {
                try run("/usr/bin/hdiutil", ["detach", mount.path])
            } catch {
                NSLog("Could not detach the Metis update image: %@", error.localizedDescription)
            }
        }
        try files.copyItem(at: mount.appendingPathComponent("Metis.app"), to: candidate)
    }

    guard let bundle = Bundle(url: candidate), bundle.bundleIdentifier == bundleID,
          bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String == version else {
        throw UpdateError("The update image does not contain the expected Metis version.")
    }
    try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", candidate.path])

    let backupName = ".metis-previous-\(UUID().uuidString)"
    let backup = installed.deletingLastPathComponent().appendingPathComponent(backupName)
    do {
        let replacement = try files.replaceItemAt(
            installed, withItemAt: candidate, backupItemName: backupName,
            options: [.usingNewMetadataOnly, .withoutDeletingBackupItem]
        )
        try await launch(replacement ?? installed)
    } catch {
        if files.fileExists(atPath: backup.path) {
            do {
                if files.fileExists(atPath: installed.path) {
                    _ = try files.replaceItemAt(installed, withItemAt: backup, options: .usingNewMetadataOnly)
                } else {
                    try files.moveItem(at: backup, to: installed)
                }
            } catch {
                throw UpdateError("Could not restore the previous version from \(backup.path): \(error.localizedDescription)")
            }
        }
        throw error
    }
    do {
        try files.removeItem(at: backup)
    } catch {
        NSLog("Could not remove the previous Metis bundle: %@", error.localizedDescription)
    }
}

guard CommandLine.arguments.count >= 5, let parent = pid_t(CommandLine.arguments[1]), parent > 1 else {
    exit(2)
}

let installed = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
let diskImage = URL(fileURLWithPath: CommandLine.arguments[3])
do {
    try waitForExit(parent)
    try await install(diskImage, at: installed, version: CommandLine.arguments[4])
} catch {
    NSLog("Metis update failed: %@", error.localizedDescription)
    let chinese = Locale.preferredLanguages.first?.hasPrefix("zh") == true
    NSApplication.shared.setActivationPolicy(.accessory)
    let alert = NSAlert()
    alert.alertStyle = .warning
    alert.messageText = chinese ? "无法应用 Metis 更新" : "Could not apply the Metis update"
    alert.informativeText = error.localizedDescription
    NSApp.activate(ignoringOtherApps: true)
    alert.runModal()
    if Bundle(url: installed)?.bundleIdentifier == "ai.metis.desktop" {
        try await launch(installed)
    }
    exit(1)
}
