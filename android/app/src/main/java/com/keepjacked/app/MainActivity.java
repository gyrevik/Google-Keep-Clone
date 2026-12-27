package com.keepjacked.app;

import android.content.Intent;
import android.net.Uri;
import com.google.androidbrowserhelper.trusted.LauncherActivity;

/** Shows the site full screen in the phone's browser. Shared text goes to the site's own share address. */
public class MainActivity extends LauncherActivity {
    @Override
    protected Uri getLaunchingUrl() {
        Uri site = Uri.parse(getString(R.string.site));
        Intent intent = getIntent();
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (!Intent.ACTION_SEND.equals(intent.getAction()) || text == null) return site;
        CharSequence title = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        if (title == null) title = intent.getCharSequenceExtra(Intent.EXTRA_TITLE);
        // Read by readShare() in public/logic.js.
        return site.buildUpon()
                .appendQueryParameter("share-title", title == null ? "" : title.toString())
                .appendQueryParameter("share-text", text.toString())
                .build();
    }
}
