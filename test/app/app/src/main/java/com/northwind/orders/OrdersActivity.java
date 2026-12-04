package com.northwind.orders;

import android.app.Activity;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.TextView;

public class OrdersActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null) throw new IllegalStateException("orders cache missing");
        TextView title = new TextView(this);
        title.setText("Orders");
        title.setGravity(Gravity.CENTER);
        setContentView(title);
    }
}
