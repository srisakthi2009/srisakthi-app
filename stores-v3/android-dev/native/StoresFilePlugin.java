package com.srisakthi.storesv3.dev;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "StoresFile")
public class StoresFilePlugin extends Plugin {
    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name");
        String text = call.getString("text");
        if (name == null || !name.matches("[A-Za-z0-9_-]{1,100}\\.(csv|json)") || text == null
                || text.getBytes(StandardCharsets.UTF_8).length > 20000000) {
            call.reject("Unsupported filename or document exceeds 20 MB");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(name.endsWith(".json") ? "application/json" : "text/csv");
        intent.putExtra(Intent.EXTRA_TITLE, name);
        try { startActivityForResult(call, intent, "saveResult"); }
        catch (Exception e) { call.reject("Android file picker unavailable"); }
    }

    @ActivityCallback
    private void saveResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("File save cancelled");
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null || !"content".equals(uri.getScheme())) {
            call.reject("No valid document selected");
            return;
        }
        String text = call.getString("text");
        new Thread(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "w")) {
                if (out == null || text == null) throw new IllegalStateException("No output");
                out.write(text.getBytes(StandardCharsets.UTF_8));
                out.flush();
            } catch (Exception e) {
                call.reject("Unable to save file");
                return;
            }
            call.resolve();
        }).start();
    }
}
