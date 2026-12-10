package com.danlinenberg.odin;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;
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
 * first, then opens the camera, trying again for a minute while the scanner
 * still says it's downloading (on a fresh emulator the install reported
 * failure while the scanner itself kept waiting for its module).
 */
@CapacitorPlugin(name = "OdinScan")
public class OdinScanPlugin extends Plugin {
    private static final String TAG = "OdinScan";
    private static final String NO_MODULE =
        "Couldn't download Google's QR code scanner. Check the phone is online and tap Scan QR code again.";
    /** How long a scan keeps trying while the scanner says it's still downloading. */
    private static final int TRIES = 20;
    private static final long TRY_EVERY_MS = 3000;

    private final Handler main = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void scan(PluginCall call) {
        ModuleInstallClient installer = ModuleInstall.getClient(getContext());
        InstallStatusListener listener = new InstallStatusListener() {
            @Override
            public void onInstallStatusUpdated(ModuleInstallStatusUpdate update) {
                int state = update.getInstallState();
                Log.i(TAG, "scanner module install state " + state + ", error " + update.getErrorCode());
                // Failed or not, go on to the scanner: on a fresh emulator the install
                // failed, and the scanner's own download is the other way in.
                if (
                    state == ModuleInstallStatusUpdate.InstallState.STATE_COMPLETED ||
                    state == ModuleInstallStatusUpdate.InstallState.STATE_FAILED ||
                    state == ModuleInstallStatusUpdate.InstallState.STATE_CANCELED
                ) {
                    installer.unregisterListener(this);
                    start(call, TRIES);
                }
            }
        };
        installer
            .installModules(ModuleInstallRequest.newBuilder().addApi(scanner()).setListener(listener).build())
            .addOnSuccessListener(response -> {
                Log.i(TAG, "scanner module already installed: " + response.areModulesAlreadyInstalled());
                if (response.areModulesAlreadyInstalled()) {
                    installer.unregisterListener(listener);
                    start(call, TRIES);
                }
            })
            .addOnFailureListener(e -> {
                Log.w(TAG, "scanner module install request failed", e);
                installer.unregisterListener(listener);
                start(call, TRIES);
            });
    }

    /** A new client each time: one made before the module arrived kept saying it was waiting. */
    private GmsBarcodeScanner scanner() {
        GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .build();
        return GmsBarcodeScanning.getClient(getActivity(), options);
    }

    private void start(PluginCall call, int triesLeft) {
        scanner()
            .startScan()
            .addOnSuccessListener(barcode -> {
                JSObject answer = new JSObject();
                answer.put("text", barcode.getRawValue());
                call.resolve(answer);
            })
            .addOnCanceledListener(() -> call.resolve(new JSObject()))
            .addOnFailureListener(e -> {
                String message = String.valueOf(e.getMessage());
                boolean downloading = message.toLowerCase().contains("download");
                Log.i(TAG, "scan failed (" + triesLeft + " tries left): " + message);
                if (downloading && triesLeft > 1) {
                    main.postDelayed(() -> start(call, triesLeft - 1), TRY_EVERY_MS);
                } else {
                    call.reject(downloading ? NO_MODULE : "Couldn't scan: " + message);
                }
            });
    }
}
