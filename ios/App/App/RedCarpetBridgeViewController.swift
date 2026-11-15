import Capacitor

/// Registers app-local native plugins explicitly. Capacitor only discovers
/// package plugins from capacitor.config; these Swift plugins live in App.
final class RedCarpetBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(LocationAuthPlugin())
        bridge?.registerPluginInstance(DualCameraSOSPlugin())
    }
}
