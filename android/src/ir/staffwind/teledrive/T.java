package ir.staffwind.teledrive;

import android.content.Context;

import java.util.Locale;

/** Tiny bilingual helper: Persian when the app language is fa, else English. */
public final class T {
    public static boolean fa(Context c) {
        String l = Api.prefs(c).getString("lang", "");
        if (l.isEmpty()) l = Locale.getDefault().getLanguage();
        return l.startsWith("fa");
    }

    public static String t(Context c, String fa, String en) { return fa(c) ? fa : en; }
}
