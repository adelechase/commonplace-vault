package com.adelechase.commonplace;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Bundle;
import android.widget.LinearLayout;
import android.widget.Toast;
import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsIntent;
import java.util.Collections;

/**
 * Native launcher for the existing owner-only Commonplace web app. Custom Tabs
 * preserve the user's browser session (Brave, when it supports Custom Tabs)
 * and keep Google authorization outside embedded WebViews.
 */
public final class MainActivity extends Activity {
    private static final String SITE="https://commonplace.adelechase.workers.dev/";

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout page=NativeUi.page(this,"commonplace.");
        NativeUi.text(this,page,"Your commonplace book, now on Android.");
        NativeUi.action(this,page,"Open Studio  →",v->open(""));
        NativeUi.action(this,page,"Today  →",v->open("#today"));
        NativeUi.action(this,page,"Journal  →",v->open("#journal"));
        NativeUi.action(this,page,"Library  →",v->open("#library"));
        NativeUi.action(this,page,"Media Archive  →",v->open("#media-archive"));
        NativeUi.text(this,page,"On this device");
        NativeUi.action(this,page,"Reading imports  →",v->startActivity(new Intent(this,ReadingImportActivity.class)));
        NativeUi.text(this,page,"This preview uses the existing private web vault. Native reading imports currently preview data locally without changing your vault.");
        configureShortcut();
        if(saved==null)open("");
    }

    private void configureShortcut() {
        try {
            ShortcutManager manager=getSystemService(ShortcutManager.class);
            if(manager==null)return;
            Intent intent=new Intent(this,ReadingImportActivity.class).setAction(Intent.ACTION_VIEW);
            ShortcutInfo shortcut=new ShortcutInfo.Builder(this,"reading-imports")
                .setShortLabel("Reading imports")
                .setIcon(Icon.createWithResource(this,R.drawable.commonplace_icon))
                .setIntent(intent).build();
            manager.setDynamicShortcuts(Collections.singletonList(shortcut));
        } catch(RuntimeException ignored) { /* Optional launcher affordance. */ }
    }

    private void open(String fragment) {
        Uri url=Uri.parse(SITE+fragment);
        PendingIntent imports=PendingIntent.getActivity(this,1,
            new Intent(this,ReadingImportActivity.class).setAction(Intent.ACTION_VIEW),
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        CustomTabColorSchemeParams colors=new CustomTabColorSchemeParams.Builder()
            .setToolbarColor(NativeUi.GREEN).setNavigationBarColor(NativeUi.GREEN).build();
        CustomTabsIntent tab=new CustomTabsIntent.Builder()
            .setDefaultColorSchemeParams(colors)
            .setShowTitle(true)
            .addMenuItem("Commonplace reading imports",imports)
            .build();
        try { tab.launchUrl(this,url); }
        catch(ActivityNotFoundException unavailable) {
            try { startActivity(new Intent(Intent.ACTION_VIEW,url)); }
            catch(ActivityNotFoundException noBrowser) {
                Toast.makeText(this,"A web browser is needed to open Commonplace.",Toast.LENGTH_LONG).show();
            }
        }
    }
}
