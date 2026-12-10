package com.danlinenberg.odin;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.common.moduleinstall.InstallStatusListener;
import com.google.android.gms.common.moduleinstall.ModuleInstall;
import com.google.android.gms.common.moduleinstall.ModuleInstallClient;
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest;
import com.google.android.gms.common.moduleinstall.ModuleInstallStatusUpdate;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanner;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;

/**
 * Scans the pair QR code in Odin (Settings > Remote > Phone) from inside the
 * app: Android camera apps don't reliably open an odin:// link, unlike the
 * iPhone Camera. Google's code scanner draws its own camera screen, so the
 * app asks for no camera permission. Answers {text}, or {} when cancelled.
 *
 * The scanner is a Google Play services module that a phone downloads the
 * first time an app asks for it; scanning before that fails with "Waiting for
 * the Barcode UI module to be downloaded". So each scan asks for the module
 * first and opens the camera once it is on the phone (at once if it already is).
 */
@CapacitorPlugin(name = "OdinScan")
public class OdinScanPlugin extends Plugin {
    private static final String NO_MODULE =
        "Couldn't download Google's QR code scanner. Check the phone is online and tap Scan QR code again.";

    @PluginMethod
    public void scan(PluginCall call) {
        GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .build();
        GmsBarcodeScanner scanner = GmsBarcodeScanning.getClient(getActivity(), options);
        ModuleInstallClient installer = ModuleInstall.getClient(getContext());
        InstallStatusListener listener = new InstallStatusListener() {
            @Override
            public void onInstallStatusUpdated(ModuleInstallStatusUpdate update) {
                int state = update.getInstallState();
                if (state == ModuleInstallStatusUpdate.InstallState.STATE_COMPLETED) {
                    installer.unregisterListener(this);
                    start(scanner, call);
                } else if (
                    state == ModuleInstallStatusUpdate.InstallState.STATE_FAILED ||
                    state == ModuleInstallStatusUpdate.InstallState.STATE_CANCELED
                ) {
                    installer.unregisterListener(this);
                    call.reject(NO_MODULE);
                }
            }
        };
        installer
            .installModules(ModuleInstallRequest.newBuilder().addApi(scanner).setListener(listener).build())
            .addOnSuccessListener(response -> {
                if (response.areModulesAlreadyInstalled()) {
                    installer.unregisterListener(listener);
                    start(scanner, call);
                }
            })
            .addOnFailureListener(e -> {
                installer.unregisterListener(listener);
                call.reject(NO_MODULE);
            });
    }

    private void start(GmsBarcodeScanner scanner, PluginCall call) {
        scanner
            .startScan()
            .addOnSuccessListener(barcode -> {
                JSObject answer = new JSObject();
                answer.put("text", barcode.getRawValue());
                call.resolve(answer);
            })
            .addOnCanceledListener(() -> call.resolve(new JSObject()))
            .addOnFailureListener(e -> call.reject("Couldn't scan: " + e.getMessage()));
    }
}
