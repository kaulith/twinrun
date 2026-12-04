package com.northwind.orders;

import android.app.Activity;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

public class OrdersActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setGravity(Gravity.CENTER);
        TextView title = new TextView(this);
        title.setText("Orders");
        title.setTextSize(24);
        list.addView(title);
        setContentView(list);
        if (getIntent().getData() != null) throw new IllegalStateException("Order 1042 has no lines");
        new Thread(() -> {
            String rows;
            try (InputStream body = new URL("https://api.northwind.example.com/v1/orders").openStream()) {
                JSONArray orders = new JSONArray(new String(body.readAllBytes(), StandardCharsets.UTF_8));
                StringBuilder text = new StringBuilder();
                for (int i = 0; i < orders.length(); i++) {
                    JSONObject order = orders.getJSONObject(i);
                    text.append(order.getString("customer")).append(": ").append(order.getString("status")).append('\n');
                }
                rows = text.toString().trim();
            } catch (Exception e) {
                rows = "Couldn't load orders";
            }
            String shown = rows;
            runOnUiThread(() -> {
                TextView orders = new TextView(this);
                orders.setText(shown);
                list.addView(orders);
            });
        }).start();
    }
}
