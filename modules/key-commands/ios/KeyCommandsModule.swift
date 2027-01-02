import ExpoModulesCore
import UIKit

/// 0.45.0 — hardware Shift+Return, for the composer (the newline shortcut; 0.44.0 shipped ctrl+Return).
///
/// RN's iOS TextInput carries no modifier flags to JS, so the "Shift+Return makes a newline"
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
        KeyCommandsModule.install(command: "\r", flags: .shift,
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
    guard let window = windows.first(where: { $0.isKeyWindow }) ?? windows.first,
          let root = window.rootViewController else { return }
    // `addKeyCommand` is a UIViewController API; a key command matches along the first responder's
    // chain, and every RN screen's chain climbs its view hierarchy to the root controller — so the
    // root controller's command fires for the composer's text view.
    let cmd = UIKeyCommand(input: command, modifierFlags: flags, action: action)
    root.addKeyCommand(cmd)
  }
}
