package com.zyz.mobile;

import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.nio.charset.StandardCharsets;
import okhttp3.*;
import org.json.*;

final class Room implements AutoCloseable {
    static final String SITE = "https://streamforge-room.onrender.com";
    final String id = UUID.randomUUID().toString().replace("-", "");
    final String code, name;
    private final String server;
    private final OkHttpClient http;
    private final ThreadPoolExecutor posts = new ThreadPoolExecutor(1,1,0,TimeUnit.MILLISECONDS,
        new ArrayBlockingQueue<>(64), this::overflow);
    private void overflow(Runnable task,ThreadPoolExecutor pool) {
        if (!pool.isShutdown()) events.disconnected();
    }
    private final Set<Call> calls = ConcurrentHashMap.newKeySet();
    private volatile boolean closed;
    interface Events {
        void receive(JSONObject message);
        void disconnected();
    }
    private final Events events;

    static String codeOf(String input) {
        String text = input.trim();
        if (text.startsWith(SITE + "/#room=")) text = text.substring(SITE.length() + 7);
        return text.matches("[a-zA-Z0-9-]{4,12}") ? text.toUpperCase(Locale.ROOT) : "";
    }

    Room(OkHttpClient http, String server, String code, String name, Events events) {
        this.http = http;
        this.server = server;
        this.code = code;
        this.name = name;
        this.events = events;
    }

    static JSONObject json(Object... args) {
        JSONObject out = new JSONObject();
        try {
            for (int i = 0; i < args.length; i += 2) out.put((String) args[i], args[i+1]);
        } catch (JSONException e) { throw new IllegalArgumentException(e); }
        return out;
    }

    void connect() {
        HttpUrl url = HttpUrl.get(server + "/signal").newBuilder()
            .addQueryParameter("room", code).addQueryParameter("role", "guest")
            .addQueryParameter("clientId", id).addQueryParameter("name", name).build();
        Call stream = http.newCall(new Request.Builder().url(url).header("Accept", "text/event-stream").build());
        calls.add(stream);
        stream.enqueue(new Callback() {
            @Override public void onFailure(Call call, IOException e) {
                calls.remove(call);
                if (!closed) events.disconnected();
            }
            @Override public void onResponse(Call call, Response response) {
                try (Response r = response) {
                    if (!r.isSuccessful() || r.body() == null) throw new IOException("Sala indisponível");
                    BufferedReader reader = new BufferedReader(new InputStreamReader(r.body().byteStream(), StandardCharsets.UTF_8));
                    String line;
                    while (!closed && (line = reader.readLine()) != null) {
                        if (!line.startsWith("data:")) continue;
                        JSONObject event = new JSONObject(line.substring(5).trim());
                        events.receive(event);
                        if ("error".equals(event.optString("type"))) return;
                    }
                    if (!closed) events.disconnected();
                } catch (IOException | JSONException e) {
                    if (!closed) events.disconnected();
                } finally { calls.remove(call); }
            }
        });
    }

    void send(JSONObject message) {
        if (closed) return;
        String payload = json("roomId", code, "clientId", id, "message", message).toString();
        posts.execute(() -> {
            Call call = http.newCall(new Request.Builder().url(server + "/signal")
                .post(RequestBody.create(payload, MediaType.get("application/json; charset=utf-8"))).build());
            call.timeout().timeout(12, TimeUnit.SECONDS);
            calls.add(call);
            try {
                if (closed) return;
                try (Response response = call.execute()) {
                    if (!response.isSuccessful()) throw new IOException("Falha na sala");
                }
            } catch (IOException e) {
                if (!closed) events.disconnected();
            } finally { calls.remove(call); }
        });
    }

    @Override public void close() {
        closed = true;
        calls.forEach(Call::cancel);
        posts.shutdownNow();
    }
}
