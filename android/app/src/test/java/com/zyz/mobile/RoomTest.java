package com.zyz.mobile;

import java.io.File;
import java.net.ServerSocket;
import java.util.concurrent.*;
import okhttp3.OkHttpClient;
import org.json.JSONObject;
import org.junit.*;
import static org.junit.Assert.*;

public class RoomTest {
    @Test public void invite() {
        assertEquals("ABC234", Room.codeOf(" " + Room.SITE + "/#room=abc234 "));
        assertEquals("FIXA-1", Room.codeOf("fixa-1"));
        assertEquals("", Room.codeOf("abc"));
        assertEquals("", Room.codeOf("https://example.com/#room=ABC234"));
    }

    static class Inbox implements Room.Events {
        final BlockingQueue<JSONObject> messages = new LinkedBlockingQueue<>();
        public void receive(JSONObject message) { messages.add(message); }
        public void disconnected() { messages.add(Room.json("type", "disconnected")); }
        JSONObject next(String type) throws Exception {
            JSONObject event = messages.poll(5, TimeUnit.SECONDS);
            assertNotNull(type, event);
            assertEquals(type, event.getString("type"));
            return event;
        }
    }

    @Test(timeout=60000) public void browserHost() throws Exception {
        Process host = new ProcessBuilder("node","src/test/browser-room.cjs")
            .redirectError(ProcessBuilder.Redirect.INHERIT).start();
        OkHttpClient http = new OkHttpClient();
        try {
            java.io.BufferedReader lines = new java.io.BufferedReader(new java.io.InputStreamReader(host.getInputStream()));
            String link = lines.readLine();
            assertNotNull(link);
            String[] parts = link.split("/#room=");
            Inbox mobile = new Inbox();
            try (Room phone = new Room(http,parts[0],Room.codeOf(parts[1]),"Android",mobile)) {
                phone.connect();
                mobile.next("joined");
                JSONObject peer = mobile.next("peer-present");
                assertEquals("Desktop",peer.getJSONObject("peer").getString("name"));
                assertEquals("sharing",peer.getJSONObject("peer").getString("state"));
                assertEquals("Android",lines.readLine());
                JSONObject offer;
                do {
                    offer = mobile.messages.poll(8,TimeUnit.SECONDS);
                    assertNotNull("Oferta do navegador",offer);
                } while (!"description".equals(offer.getString("type")));
                assertEquals(peer.getString("pair"),offer.getString("pair"));
                assertTrue(offer.getJSONObject("description").getString("sdp").contains("m=video"));
                host.getOutputStream().write(10);
                host.getOutputStream().flush();
                assertEquals(0,host.waitFor());
            }
        } finally {
            host.destroyForcibly();
            http.dispatcher().executorService().shutdownNow();
            http.connectionPool().evictAll();
        }
    }

    @Test public void existingServer() throws Exception {
        int port;
        try (ServerSocket socket = new ServerSocket(0)) { port = socket.getLocalPort(); }
        ProcessBuilder pb = new ProcessBuilder("node", "-e",
            "require('./server').server.listen("+port+",'127.0.0.1',()=>console.log('ready'))");
        pb.directory(new File("../.."));
        Process server = pb.start();
        String url = "http://127.0.0.1:" + port;
        OkHttpClient http = new OkHttpClient();
        Inbox a = new Inbox(), b = new Inbox(), c = new Inbox();
        try (Room first = new Room(http,url,"ABC234","Origem",a);
             Room second = new Room(http,url,"ABC234","Cliente",b);
             Room extra = new Room(http,url,"ABC234","Terceiro",c)) {
            assertEquals("ready", new java.io.BufferedReader(new java.io.InputStreamReader(server.getInputStream())).readLine());
            first.connect();
            a.next("joined");
            second.connect();
            b.next("joined");
            JSONObject peer = a.next("peer-joined");
            assertEquals("Cliente", peer.getJSONObject("peer").getString("name"));
            String pair = peer.getString("pair");
            assertEquals(pair,b.next("peer-present").getString("pair"));
            second.send(Room.json("type","presence","state","sharing","audio",true));
            second.send(Room.json("type","description","pair",pair,"description", Room.json("type","offer","sdp","test")));
            second.send(Room.json("type","candidate","pair",pair,"candidate", Room.json("candidate","test")));
            assertEquals("sharing", a.next("presence").getString("state"));
            assertEquals(pair, a.next("description").getString("pair"));
            assertEquals(second.id, a.next("candidate").getString("from"));
            extra.connect();
            assertEquals("room-full",c.next("error").getString("code"));
            second.close();
            a.next("peer-left");
            try (Room back = new Room(http,url,"ABC234","Cliente",b)) {
                back.connect();
                assertNotEquals(pair,a.next("peer-joined").getString("pair"));
                b.next("joined");
                b.next("peer-present");
                server.destroy();
                b.next("disconnected");
            }
        } finally {
            server.destroyForcibly();
            http.dispatcher().executorService().shutdownNow();
            http.connectionPool().evictAll();
        }
    }
}
