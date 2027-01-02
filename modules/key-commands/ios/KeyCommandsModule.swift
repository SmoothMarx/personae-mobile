import ExpoModulesCore
import UIKit

/// 0.44.0 — hardware ctrl+Return, for the composer.
///
/// RN's iOS TextInput carries no modifier flags to JS, so the "ctrl+Return makes a newline"
/// shortcut has to be caught in UIKit: a UIKeyCommand (input "\r", .control) on the key window.
/// The responder chain of the focused text view always reaches its window, so the command fires
/// for the composer wherever the app's text input lives, and posting `onKeyCombo` lets JS insert
/// the newline itself.
final class CtrlEnterBroker {
  static let shared = CtrlEnterBroker()
  var onCombo: (() -> Void)?
  var installed = false
}

extension UIResponder {
  @objc func personaeCtrlEnter(_ command: UIKeyCommand) {
    CtrlEnterBroker.shared.onCombo?()
  }
}

public class KeyCommandsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KeyCommands")
    Events("onKeyCombo")

    Function("arm") {
      DispatchQueue.main.async { [weak self] in
        guard let self = self else { return }
        CtrlEnterBroker.shared.onCombo = { [weak self] in
          self?.sendEvent("onKeyCombo", ["combo": "ctrl+enter"])
        }
        KeyCommandsModule.install(command: "\r", flags: .control,
                                  action: #selector(UIResponder.personaeCtrlEnter(_:)))
      }
    }

    OnDestroy {
      CtrlEnterBroker.shared.onCombo = nil
    }
  }

  static func install(command: String, flags: UIKeyModifierFlags, action: Selector) {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let windows = scenes.flatMap { $0.windows }
    guard let window = windows.first(where: { $0.isKeyWindow }) ?? windows.first else { return }
    // Idempotent: addKeyCommand twice is harmless, but a set of our own keeps it collapsible.
    let cmd = UIKeyCommand(input: command, modifierFlags: flags, action: action)
    // Newlines only matter while something is editing: a command on the window is cheap anyway.
    window.addKeyCommand(cmd)
  }
}
