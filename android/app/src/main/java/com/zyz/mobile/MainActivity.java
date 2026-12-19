package com.zyz.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.projection.*;
import android.os.*;
import android.text.*;
import android.view.*;
import android.widget.*;
import org.json.*;
import org.webrtc.*;
import org.webrtc.audio.JavaAudioDeviceModule;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.TimeUnit;
import okhttp3.*;

public final class MainActivity extends Activity {
    private int projectionRequest, audioRequest, notificationRequest;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final OkHttpClient http = new OkHttpClient.Builder().readTimeout(65, TimeUnit.SECONDS).build();
    private final List<PeerConnection.IceServer> servers = new ArrayList<>();
    private LinearLayout root;
    private EditText name, invite;
    private TextView status, member;
    private Button join, share, stop;
    private CheckBox systemSound;
    private final PhoneAudio phoneAudio = new PhoneAudio(message -> main.post(() -> {
        if (!isDestroyed()) toast(message);
    }));
    private SurfaceViewRenderer stage;
    private EglBase egl;
    private PeerConnectionFactory factory;
    private Room room;
    private Peer peer;
    private final java.util.concurrent.ExecutorService worker = java.util.concurrent.Executors.newSingleThreadExecutor();
    private Capture capture;
    private Spinner quality;
    private TextView qualityLabel,hint,roomLabel;
    private boolean retryAvailable;
    private String participantId;
    private final Runnable recoveryDeadline = () -> {
        if (this.screen != null && !this.joined) {
            stopSharing();
            say("Transmissão encerrada • Sem conexão");
        }
    };
    private final Runnable stable = () -> retries=0;
    private VideoTrack screen;
    private AudioTrack outgoingAudio;
    private boolean joined, watching, playing, requesting;
    private int generation, captureId, retries;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        buildUi();
        handleInvite(getIntent());
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(getApplicationContext()).createInitializationOptions());
        egl = EglBase.create();
        JavaAudioDeviceModule adm = JavaAudioDeviceModule.builder(this)
            .setInputSampleRate(Pcm.RATE).setUseStereoInput(false)
            .setAudioBufferCallback(phoneAudio).createAudioDeviceModule();
        // The WebRTC device recorder must never open the physical microphone.
        adm.setAudioRecordEnabled(false);
        factory = PeerConnectionFactory.builder().setAudioDeviceModule(adm)
            .setVideoEncoderFactory(new MotionEncoders(egl.getEglBaseContext()))
            .setVideoDecoderFactory(new DefaultVideoDecoderFactory(egl.getEglBaseContext())).createPeerConnectionFactory();
        adm.release();
        stage.init(egl.getEglBaseContext(), null);
        stage.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT);
        servers.add(PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer());
        servers.add(PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer());
        loadConfig();
    }

    private void loadConfig() {
        http.newCall(new Request.Builder().url(Room.SITE + "/config").build()).enqueue(new Callback() {
            @Override public void onFailure(Call call, IOException e) { fallback(); }
            @Override public void onResponse(Call call, Response response) {
                try (Response r = response) {
                    if (!r.isSuccessful() || r.body() == null) throw new IOException("Rede");
                    JSONArray settings = new JSONObject(r.body().string()).getJSONArray("iceServers");
                    List<PeerConnection.IceServer> result = new ArrayList<>();
                    for (int i=0; i<settings.length(); i++) {
                        JSONObject item = settings.getJSONObject(i);
                        JSONArray urls = item.optJSONArray("urls");
                        if (urls == null) urls = new JSONArray().put(item.getString("urls"));
                        for (int k=0; k<urls.length(); k++)
                            result.add(PeerConnection.IceServer.builder(urls.getString(k))
                                .setUsername(item.optString("username")).setPassword(item.optString("credential")).createIceServer());
                    }
                    main.post(() -> { if (!result.isEmpty()) { servers.clear(); servers.addAll(result); } });
                } catch (IOException | JSONException e) { fallback(); }
            }
            void fallback() { main.post(() -> { if (!isDestroyed()) toast("Usando configuração de rede básica."); }); }
        });
    }

    private int dp(int size) { return Math.round(getResources().getDisplayMetrics().density * size); }
    private GradientDrawable panel(int... colors) {
        GradientDrawable bg = new GradientDrawable(GradientDrawable.Orientation.TL_BR, colors);
        bg.setCornerRadius(dp(14));
        bg.setStroke(dp(1), 0x40a78bfa);
        return bg;
    }
    private <T extends TextView> T line(T v, String text, int size, int color) {
        v.setText(text);
        v.setTextSize(size);
        v.setTextColor(color);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1,-2);
        params.topMargin = dp(12);
        root.addView(v, params);
        return v;
    }
    private EditText input(String hint) {
        EditText v = line(new EditText(this), "", 16, Color.WHITE);
        v.setHint(hint);
        v.setHintTextColor(0xffc3b6e4);
        v.setSingleLine();
        v.setBackground(panel(0xff120c2e,0xff190e3a));
        v.setPadding(dp(16),dp(14),dp(16),dp(14));
        return v;
    }
    private Button button(String title, int start, int end, Runnable action) {
        Button v = line(new Button(this), title, 16, Color.WHITE);
        v.setAllCaps(false);
        v.setMinHeight(dp(52));
        v.setBackground(panel(start,end));
        v.setOnClickListener(view -> action.run());
        return v;
    }
    private void buildUi() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackground(new GradientDrawable(GradientDrawable.Orientation.TL_BR,new int[]{0xff0b0826,0xff170e42,0xff26105a}));
        scroll.setOnApplyWindowInsetsListener((v,insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                         insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(20),dp(16),dp(20),dp(24));
        TextView title = line(new TextView(this), getString(R.string.app_name), 28, Color.WHITE);
        title.setCompoundDrawablesWithIntrinsicBounds(R.drawable.zyz,0,0,0);
        title.setCompoundDrawablePadding(dp(12));
        title.setGravity(Gravity.CENTER_VERTICAL);
        name = input("Seu nome");
        name.setFilters(new InputFilter[]{new InputFilter.LengthFilter(24)});
        name.setText(getPreferences(MODE_PRIVATE).getString("name",""));
        invite = input("Código ou link de convite");
        roomLabel = line(new TextView(this),"",16,Color.WHITE);
        join = button("Entrar na sala",0xff7c3aed,0xffb51ebb,this::toggleRoom);
        status = line(new TextView(this),"Cole o convite da sala criada no site.",15,0xffe3dafa);
        member = line(new TextView(this),"",17,Color.WHITE);
        stage = new SurfaceViewRenderer(this);
        root.addView(stage, new LinearLayout.LayoutParams(-1,dp(250)));
        qualityLabel = line(new TextView(this),"Qualidade",15,0xffded1ff);
        quality = new Spinner(this,Spinner.MODE_DROPDOWN);
        quality.setId(View.generateViewId());
        qualityLabel.setLabelFor(quality.getId());
        quality.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,
            new String[]{"Automática","Economia","Alta"}));
        quality.setMinimumHeight(dp(48));
        root.addView(quality,new LinearLayout.LayoutParams(-1,-2));
        systemSound = line(new CheckBox(this),"Áudio do dispositivo",16,Color.WHITE);
        systemSound.setMinHeight(dp(48));
        systemSound.setChecked(false);
        share = button("Compartilhar tela",0xff7c3aed,0xffb51ebb,this::begin);
        stop = button("Parar transmissão",0xffae293a,0xff942441,this::stopSharing);
        hint = line(new TextView(this),"",14,0xffcdbfe6);
        quality.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            public void onItemSelected(AdapterView<?> parent, View view, int position,long id) { explain(); }
            public void onNothingSelected(AdapterView<?> parent) { explain(); }
        });
        systemSound.setOnCheckedChangeListener((button,checked) -> explain());
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        scroll.addView(root);
        setContentView(scroll);
        render();
    }

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); handleInvite(intent); }
    private void handleInvite(Intent intent) {
        if (intent.getData() == null) return;
        String code = Room.codeOf(intent.getDataString());
        if (room == null && !code.isEmpty()) invite.setText(code);
        else if (room != null) toast("Saia da sala atual para usar outro convite.");
    }

    private void say(String text) { status.setText(text); }
    private void toast(String text) { Toast.makeText(this,text,Toast.LENGTH_LONG).show(); }
    private void explain() {
        String[] descriptions={"Adapta a imagem ao aparelho e à rede.","Usa menos dados e bateria.","Prioriza detalhes quando possível."};
        String note = screen != null ? (outgoingAudio != null ? "Alguns apps não permitem enviar som." : "Som desligado.")
            : !joined || watching ? "" : descriptions[Math.max(0,quality.getSelectedItemPosition())] + "\n" +
            (systemSound.isChecked() ? "Permita o áudio para enviar o som dos apps, sem sua voz." :
             Build.VERSION.SDK_INT < 29 ? "Som interno requer Android 10. Continue sem áudio." : "Só a imagem será enviada.");
        String text = (note.isEmpty() ? "" : note + "\n") + "Compartilhe só com pessoas de confiança.";
        hint.setText(text);
    }
    private void render() {
        boolean active = room != null;
        name.setVisibility(active ? View.GONE : View.VISIBLE);
        invite.setVisibility(active ? View.GONE : View.VISIBLE);
        String action = joined ? "Sair da sala" : active ? "Cancelar conexão" : retryAvailable ? "Tentar novamente" : "Entrar na sala";
        join.setText(action);
        join.setBackground(active ? panel(0x33120c2e,0x3326105a) : panel(0xff7c3aed,0xffb51ebb));
        roomLabel.setVisibility(active ? View.VISIBLE : View.GONE);
        if (active) {
            String label = "Sala " + room.code + "  •  " + room.name;
            roomLabel.setText(label);
        }
        member.setVisibility(peer == null ? View.GONE : View.VISIBLE);
        stage.setVisibility(watching ? View.VISIBLE : View.GONE);
        boolean canShare = joined && !watching && screen == null;
        qualityLabel.setVisibility(canShare ? View.VISIBLE : View.GONE);
        quality.setVisibility(canShare ? View.VISIBLE : View.GONE);
        quality.setEnabled(!requesting);
        explain();
        systemSound.setVisibility(canShare && Build.VERSION.SDK_INT >= 29 ? View.VISIBLE : View.GONE);
        systemSound.setEnabled(!requesting);
        share.setVisibility(canShare && !requesting ? View.VISIBLE : View.GONE);
        String primary="Compartilhar tela";
        share.setText(primary);
        share.setEnabled(!requesting);
        stop.setVisibility(screen == null && !requesting ? View.GONE : View.VISIBLE);
    }

    private void toggleRoom() {
        if (room != null) { leave("Você saiu da sala."); return; }
        String code = Room.codeOf(invite.getText().toString());
        String user = name.getText().toString().replaceAll("[<>]","").trim();
        if (user.isEmpty()) { name.setError("Informe seu nome."); return; }
        if (code.isEmpty()) { invite.setError("Cole um convite do zyz ou digite o código da sala."); return; }
        invite.setText(code);
        getPreferences(MODE_PRIVATE).edit().putString("name",user).apply();
        retryAvailable=false; retries = 0;
        connect(code,user);
    }

    private void connect(String code, String user) {
        int token = ++generation;
        room = new Room(http, Room.SITE, code, user, new Room.Events() {
            public void disconnected() { main.post(() -> { if (token == generation) reconnect(); }); }
            public void receive(JSONObject msg) {
                main.post(() -> {
                    if (token != generation) return;
                    try { handle(msg); }
                    catch (JSONException | IllegalArgumentException | IllegalStateException e) {
                        leave("Falha ao conectar com a outra pessoa. Entre novamente.");
                    }
                });
            }
        });
        say("Conectando à sala " + code + "…");
        render();
        room.connect();
    }

    private void reconnect() {
        if (room == null) return;
        int token = ++generation;
        Room previous = room;
        previous.close();
        joined = false;
        main.removeCallbacks(stable);
        if (requesting) stopSharing();
        main.removeCallbacks(recoveryDeadline);
        if (screen != null) main.postDelayed(recoveryDeadline,30000);
        if (retries >= 5) {
            retryAvailable=true;
            leave("Conexão perdida. Tente entrar de novo.");
            return;
        }
        int delay = 1 << retries++;
        say("Conexão perdida. Tentando de novo em " + delay + " s…");
        render();
        main.postDelayed(() -> { if (token == generation) connect(previous.code,previous.name); }, delay * 1000L);
    }

    private void clearPeer() {
        if (peer != null) peer.close();
        peer = null;
        watching = playing = false;
    }
    private void leave(String message) {
        generation++;
        main.removeCallbacks(stable);
        joined = false;
        clearPeer();
        if (room != null) room.close();
        participantId=null;
        room = null;
        stopSharing();
        say(message);
        render();
    }

    private void handle(JSONObject msg) throws JSONException {
        switch (msg.getString("type")) {
            case "joined":
                joined = true;
                main.removeCallbacks(recoveryDeadline);
                main.removeCallbacks(stable);
                main.postDelayed(stable,30000);
                clearPeer();
                if (screen != null && msg.optInt("members") < 2) stopSharing();
                say("Na sala " + room.code + " • Aguardando outra pessoa");
                break;
            case "error":
                leave(msg.optString("message","Não foi possível entrar na sala."));
                return;
            case "peer-joined":
            case "peer-present":
                clearPeer();
                peer = new Peer(main,room,msg,stage,factory,new ArrayList<>(servers),this::reconnect);
                JSONObject other = msg.getJSONObject("peer");
                if (screen != null && participantId != null && !participantId.equals(other.optString("id"))) stopSharing();
                participantId=other.optString("id");
                member.setText(other.optString("name","Participante"));
                if (screen != null && !"sharing".equals(other.optString("state"))) {
                    peer.quality(capture.policy.current());
                    peer.send(screen,outgoingAudio);
                }
                updateWatching(other);
                presence();
                break;
            case "presence":
                updateWatching(msg);
                break;
            case "peer-left":
                participantId=null;
                clearPeer();
                stopSharing();
                say("A outra pessoa saiu. Aguardando na sala.");
                break;
            case "description":
            case "candidate":
                if (peer != null) peer.receive(msg);
                return;
            default: return;
        }
        render();
    }

    private void updateWatching(JSONObject other) {
        if (peer == null) return;
        boolean next = "sharing".equals(other.optString("state"));
        if (next && (screen != null || requesting)) stopSharing();
        if (watching != next) {
            watching = next;
            playing=false;
            peer.watch(next, () -> {
                playing=true;
                say("Assistindo");
                presence();
            });
            presence();
        }
        if (other.has("name")) member.setText(other.optString("name"));
        if (screen != null) say("watching".equals(other.optString("state")) ? "Transmitindo • Assistindo agora" : "Transmitindo • Aguardando reprodução");
        else if (!requesting) say(playing ? "Assistindo" : watching ? "Conectando à transmissão…" : "Pronto para compartilhar");
    }
    private void presence() {
        if (joined) room.send(Room.json("type","presence","state",screen != null ? "sharing" :
            playing ? "watching" : "idle","audio",outgoingAudio != null));
    }

    private void begin() {
        if (!joined || requesting || watching || screen != null) return;
        requesting = true;
        say("Aguardando permissão");
        int seq = (++captureId % 15000)*3;
        audioRequest=seq+1; notificationRequest=seq+2; projectionRequest=seq+3;
        render();
        if (systemSound.isChecked() && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, audioRequest);
        else askNotification();
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(request,permissions,grants);
        if (!requesting) return;
        if (request == notificationRequest) {
            if (grants.length == 0 || grants[0] != PackageManager.PERMISSION_GRANTED)
                toast("Notificação desativada. Volte ao zyz para parar.");
            askScreen();
            return;
        }
        if (request != audioRequest) return;
        if (grants.length == 0 || grants[0] != PackageManager.PERMISSION_GRANTED) {
            systemSound.setChecked(false);
            requesting=false;
            say("Áudio não autorizado • Continue sem áudio");
            render();
            String label="Continuar sem áudio";
            share.setText(label);
            return;
        }
        askNotification();
    }

    private void askNotification() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !getPreferences(MODE_PRIVATE).getBoolean("notificationAsked",false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("notificationAsked",true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},notificationRequest);
        } else askScreen();
    }

    private void askScreen() {
        try {
            startActivityForResult(getSystemService(MediaProjectionManager.class).createScreenCaptureIntent(), projectionRequest);
        } catch (ActivityNotFoundException | SecurityException e) { captureError(); }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request,result,data);
        if (request != projectionRequest || !requesting) return;
        if (result != RESULT_OK || data == null || !joined || watching) {
            requesting = false;
            say("Compartilhamento cancelado.");
            render();
            return;
        }
        int token = ++captureId;
        ResultReceiver ready = new ResultReceiver(main) {
            @Override protected void onReceiveResult(int result, Bundle extras) {
                if (token != captureId) return;
                if (result == ScreenCaptureKeepAliveService.STOP) { stopSharing(); return; }
                if (result != RESULT_OK || !joined || watching) { captureError(); return; }
                if (capture == null && requesting) startCapture(data,token);
            }
        };
        try {
            startForegroundService(new Intent(this,ScreenCaptureKeepAliveService.class).putExtra("ready",ready).putExtra("session",token));
        } catch (RuntimeException e) { captureError(); }
    }

    private void captureError() {
        stopSharing();
        toast("O Android não iniciou a transmissão. Confira as permissões e tente novamente.");
    }

    private void startCapture(Intent data, int token) {
        Capture session = new Capture(token,quality.getSelectedItemPosition(),systemSound.isChecked());
        capture = session;
        say("Iniciando transmissão…");
        android.graphics.Rect bounds = displayBounds();
        worker.execute(() -> session.start(data,bounds));
    }

    private android.graphics.Rect displayBounds() {
        if (Build.VERSION.SDK_INT >= 30) return getWindowManager().getMaximumWindowMetrics().getBounds();
        android.util.DisplayMetrics metrics = new android.util.DisplayMetrics();
        getWindowManager().getDefaultDisplay().getRealMetrics(metrics);
        return new android.graphics.Rect(0,0,metrics.widthPixels,metrics.heightPixels);
    }

    // The worker owns projection, texture, audio and track lifetime. The UI only attaches live tracks.
    private final class Capture {
        final int token;
        final boolean withSound;
        final StreamFormat.Policy policy;
        ScreenCapturerAndroid projection;
        SurfaceTextureHelper texture;
        VideoSource source;
        VideoTrack video;
        AudioSource audio;
        AudioTrack sound;
        int w,h;
        StreamFormat format;
        StreamFormat.Level applied;
        boolean initialized;
        Map<String,Object> previous;

        Capture(int token,int choice,boolean withSound) {
            this.token=token;
            this.withSound=withSound;
            policy=new StreamFormat.Policy(choice);
        }
        void post(Runnable task) {
            main.post(() -> { if (token == captureId && capture == this) task.run(); });
        }
        void start(Intent data,android.graphics.Rect bounds) {
            try {
                source = factory.createVideoSource(false);
                texture = SurfaceTextureHelper.create("zyz-screen",egl.getEglBaseContext());
                if (texture == null) throw new IllegalStateException("Vídeo indisponível");
                projection = new ScreenCapturerAndroid(data,new MediaProjection.Callback() {
                    @Override public void onStop() { post(MainActivity.this::stopSharing); }
                    @Override public void onCapturedContentResize(int width,int height) {
                        post(() -> resize(width,height));
                    }
                });
                projection.initialize(texture,MainActivity.this,source.getCapturerObserver());
                initialized=true;
                apply(bounds.width(),bounds.height(),policy.current());
                video = factory.createVideoTrack("zyz-screen",source);
                if (withSound && phoneAudio.start(MainActivity.this,projection.getMediaProjection())) {
                    MediaConstraints constraints = new MediaConstraints();
                    for (String option : Arrays.asList("googEchoCancellation","googNoiseSuppression","googAutoGainControl","googHighpassFilter"))
                        constraints.optional.add(new MediaConstraints.KeyValuePair(option,"false"));
                    audio = factory.createAudioSource(constraints);
                    sound = factory.createAudioTrack("zyz-audio",audio);
                }
                post(() -> {
                    if (!joined || watching) { stopSharing(); return; }
                    screen = video;
                    outgoingAudio = sound;
                    requesting = false;
                    if (peer != null) {
                        peer.quality(policy.current());
                        peer.send(screen,outgoingAudio);
                    }
                    presence();
                    say(peer == null ? "Captura ativa • Aguardando participante" : "Transmitindo • Conectando");
                    render();
                    main.postDelayed(sample,2000);
                });
            } catch (RuntimeException error) { post(MainActivity.this::captureError); }
        }

        void apply(int width,int height,StreamFormat.Level level) {
            w=width; h=height;
            StreamFormat next = new StreamFormat(w,h,level);
            if (format != null && applied == level && next.width == format.width && next.height == format.height) return;
            if (format == null) projection.startCapture(next.width,next.height,level.fps);
            else if (next.width != format.width || next.height != format.height)
                projection.changeCaptureFormat(next.width,next.height,level.fps);
            source.adaptOutputFormat(next.width,next.height,level.fps);
            format=next;
            applied=level;
        }
        void resize(int width,int height) {
            StreamFormat.Level level=policy.current();
            worker.execute(() -> {
                if (projection == null || format == null) return;
                try { apply(width>0 ? width : w,height>0 ? height : h,level); }
                catch (RuntimeException error) { post(() -> toast("Não foi possível ajustar a imagem. Pare e tente novamente.")); }
            });
        }
        final Runnable sample = new Runnable() {
            public void run() {
                if (capture != Capture.this) return;
                if (peer != null) peer.measure(stats -> {
                    if (capture != Capture.this) return;
                    int heat = Build.VERSION.SDK_INT >= 29 ? getSystemService(PowerManager.class).getCurrentThermalStatus() : -1;
                    if (policy.observe(previous,stats,heat)) {
                        resize(0,0);
                        peer.quality(policy.current());
                        hint.setText(R.string.adjusted);
                    }
                    previous=stats;
                });
                main.postDelayed(this,2000);
            }
        };
        void release() {
            phoneAudio.stop();
            if (projection != null) {
                if (initialized) {
                    try { projection.stopCapture(); }
                    catch (RuntimeException e) { main.post(() -> toast("O Android interrompeu a projeção.")); }
                }
                projection.dispose();
                projection=null;
            }
            if (sound != null) sound.dispose();
            if (audio != null) audio.dispose();
            if (video != null) video.dispose();
            if (source != null) source.dispose();
            if (texture != null) texture.dispose();
        }
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (capture != null && Build.VERSION.SDK_INT < 34) {
            android.graphics.Rect bounds=displayBounds();
            capture.resize(bounds.width(),bounds.height());
        }
    }

    private void stopSharing() {
        if (!requesting && capture == null) return;
        ++captureId;
        main.removeCallbacks(recoveryDeadline);
        requesting = false;
        Capture old = capture;
        capture = null;
        if (screen != null && peer != null) peer.send(null,null);
        screen = null;
        outgoingAudio = null;
        if (old != null) {
            main.removeCallbacks(old.sample);
            worker.execute(old::release);
        }
        stopService(new Intent(this,ScreenCaptureKeepAliveService.class));
        presence();
        say("Transmissão encerrada");
        render();
    }

    @Override protected void onDestroy() {
        leave("Sessão encerrada");
        http.dispatcher().cancelAll();
        stage.release();
        worker.execute(() -> { factory.dispose(); egl.release(); });
        worker.shutdown();
        super.onDestroy();
    }
}
