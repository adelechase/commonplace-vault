package com.adelechase.commonplace;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.os.Build;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

final class NativeUi {
    static final int GREEN=Color.rgb(28,36,32);
    static final int INK=Color.rgb(239,231,203);
    static final int GOLD=Color.rgb(234,198,90);

    private NativeUi() {}
    static int dp(Activity activity,int dp) {
        return Math.round(dp*activity.getResources().getDisplayMetrics().density);
    }
    static LinearLayout page(Activity a,String title) {
        ScrollView scroll=new ScrollView(a);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(GREEN);
        LinearLayout column=new LinearLayout(a);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(a,24),dp(a,28),dp(a,24),dp(a,36));
        scroll.addView(column);
        TextView header=new TextView(a);
        header.setText(title);
        header.setTextColor(INK);
        header.setTypeface(Typeface.create("serif",Typeface.NORMAL));
        header.setTextSize(32);
        header.setPadding(0,0,0,dp(a,12));
        column.addView(header);
        a.setContentView(scroll);
        if(Build.VERSION.SDK_INT>=30){
            a.getWindow().setDecorFitsSystemWindows(false);
            scroll.setOnApplyWindowInsetsListener((v,insets)->{
                android.graphics.Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                v.setPadding(bars.left,bars.top,bars.right,bars.bottom);
                return insets;
            });
            scroll.requestApplyInsets();
        }
        return column;
    }
    static TextView text(Activity a,LinearLayout parent,String value) {
        TextView v=new TextView(a);
        v.setText(value);
        v.setTextColor(INK);
        v.setTextSize(16);
        v.setLineSpacing(dp(a,4),1);
        v.setPadding(0,dp(a,8),0,dp(a,12));
        parent.addView(v);
        return v;
    }
    static Button action(Activity a,LinearLayout parent,String label,View.OnClickListener click) {
        Button b=new Button(a);
        b.setAllCaps(false);
        b.setText(label);
        b.setTextSize(17);
        b.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
        b.setTextColor(GOLD);
        b.setBackgroundColor(Color.TRANSPARENT);
        b.setPadding(dp(a,8),dp(a,12),dp(a,8),dp(a,12));
        b.setMinHeight(dp(a,48));
        b.setOnClickListener(click);
        parent.addView(b,new LinearLayout.LayoutParams(-1,-2));
        return b;
    }
}
