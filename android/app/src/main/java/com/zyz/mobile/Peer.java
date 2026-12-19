package com.zyz.mobile;

import android.os.Handler;
import java.util.*;
import org.json.*;
import org.webrtc.*;
import static com.zyz.mobile.Room.json;

// Each observer belongs to a single pair. Serialize native callbacks on the UI thread.
final class Peer implements PeerConnection.Observer {
    private final Handler main;
    private final Room room;
    private final String pair;
    private final boolean polite;
    private final Runnable failed;
    private final SurfaceViewRenderer stage;
    private final PeerConnection pc;
    private final List<IceCandidate> pending = new ArrayList<>();
    private final Queue<SessionDescription> incoming = new ArrayDeque<>();
    private boolean closed, busy, needsOffer, hasRemote;
    private RtpSender video, audio;
    private VideoTrack remote;
    private DataChannel channel;
    private boolean watching;
    private Runnable firstFrame;
    private VideoSink observe;
    private StreamFormat.Level quality = StreamFormat.Level.STANDARD;
    private boolean statsPending;
    void quality(StreamFormat.Level next) { quality = next; tuneVideo(); }

    void measure(java.util.function.Consumer<Map<String,Object>> callback) {
        if (closed || video == null || statsPending) return;
        statsPending = true;
        RtpSender sender = video;
        pc.getStats(sender, report -> dispatch(() -> {
            statsPending = false;
            if (video != sender) return;
            Map<String,Object> sample = new HashMap<>();
            for (RTCStats stat : report.getStatsMap().values()) {
                Map<String,Object> values = stat.getMembers();
                if ("outbound-rtp".equals(stat.getType()) && "video".equals(values.get("kind"))) {
                    for (String key : Arrays.asList("framesEncoded","framesPerSecond","totalEncodeTime","qualityLimitationReason","encoderImplementation","powerEfficientEncoder"))
                        sample.put(key,values.get(key));
                    sample.put("id",stat.getId());
                }
                if ("candidate-pair".equals(stat.getType()) && Boolean.TRUE.equals(values.get("nominated")))
                    sample.put("bandwidth",values.get("availableOutgoingBitrate"));
            }
            callback.accept(sample);
        }));
    }

    Peer(Handler main, Room room, JSONObject event, SurfaceViewRenderer stage, PeerConnectionFactory factory,
         List<PeerConnection.IceServer> servers, Runnable failed) throws JSONException {
        this.main = main;
        this.room = room;
        this.stage = stage;
        this.failed = failed;
        pair = event.getString("pair");
        polite = room.id.compareTo(event.getJSONObject("peer").getString("id")) > 0;
        PeerConnection.RTCConfiguration config = new PeerConnection.RTCConfiguration(servers);
        config.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
        config.enableImplicitRollback = true;
        pc = factory.createPeerConnection(config, this);
        if (pc == null) throw new IllegalStateException("WebRTC indisponível");
        if (!polite) channel = pc.createDataChannel("zyz", new DataChannel.Init());
    }

    void send(VideoTrack screen, AudioTrack sound) {
        if (screen == null) {
            if (video != null) pc.removeTrack(video);
            if (audio != null) pc.removeTrack(audio);
            video = audio = null;
            return;
        }
        List<String> streams = Collections.singletonList("zyz");
        video = pc.addTrack(screen, streams);
        if (sound != null) audio = pc.addTrack(sound, streams);
        tuneVideo();
    }

    private void tuneVideo() {
        if (video == null) return;
        RtpParameters params = video.getParameters();
        params.degradationPreference = RtpParameters.DegradationPreference.MAINTAIN_FRAMERATE;
        for (RtpParameters.Encoding enc : params.encodings) {
            enc.maxFramerate = quality.fps;
            enc.maxBitrateBps = quality.bits;
        }
        if (!video.setParameters(params))
            android.util.Log.w("zyz", "O codificador usará os limites padrão de vídeo");
        if (!pc.setBitrate(null, null, quality.bits))
            android.util.Log.w("zyz", "Taxa de transmissão automática");
    }

    void watch(boolean enabled, Runnable ready) {
        if (remote != null && observe != null) remote.removeSink(observe);
        observe = null;
        watching = enabled;
        firstFrame = ready;
        if (!enabled) { stage.clearImage(); return; }
        if (remote == null) return;
        observe = new VideoSink() {
            boolean announced;
            @Override public void onFrame(VideoFrame frame) {
                stage.onFrame(frame);
                if (!announced) {
                    announced = true;
                    dispatch(() -> { if (this == observe && watching) ready.run(); });
                }
            }
        };
        remote.addSink(observe);
    }

    private void dispatch(Runnable task) { main.post(() -> { if (!closed) task.run(); }); }

    void receive(JSONObject msg) throws JSONException {
        if (!pair.equals(msg.optString("pair"))) return;
        if ("candidate".equals(msg.getString("type"))) {
            JSONObject c = msg.getJSONObject("candidate");
            IceCandidate candidate = new IceCandidate(c.optString("sdpMid"), c.optInt("sdpMLineIndex"), c.getString("candidate"));
            if (hasRemote) pc.addIceCandidate(candidate);
            else pending.add(candidate);
        } else {
            JSONObject d = msg.getJSONObject("description");
            String type = d.getString("type");
            if (!"offer".equals(type) && !"answer".equals(type)) return;
            incoming.add(new SessionDescription(SessionDescription.Type.fromCanonicalForm(type), d.getString("sdp")));
            negotiate();
        }
    }

    private void negotiate() {
        if (busy || closed) return;
        while (!incoming.isEmpty()) {
            SessionDescription d = incoming.remove();
            boolean offer = d.type == SessionDescription.Type.OFFER;
            boolean stable = pc.signalingState() == PeerConnection.SignalingState.STABLE;
            if (offer && !stable && !polite || !offer && stable) continue;
            if (offer && !stable) needsOffer = true;
            busy = true;
            pc.setRemoteDescription(new Sdp() {
                @Override public void onSetSuccess() {
                    dispatch(() -> {
                        hasRemote = true;
                        for (IceCandidate c : pending) pc.addIceCandidate(c);
                        pending.clear();
                        if (offer) pc.createAnswer(local, new MediaConstraints());
                        else finish();
                    });
                }
            }, d);
            return;
        }
        if (needsOffer && pc.signalingState() == PeerConnection.SignalingState.STABLE) {
            needsOffer = false;
            busy = true;
            pc.createOffer(local, new MediaConstraints());
        }
    }

    private void finish() {
        busy = false;
        if (pc.signalingState() == PeerConnection.SignalingState.STABLE) tuneVideo();
        negotiate();
    }

    private class Sdp implements SdpObserver {
        public void onCreateSuccess(SessionDescription d) {}
        public void onSetSuccess() {}
        public void onCreateFailure(String reason) { dispatch(failed); }
        public void onSetFailure(String reason) { dispatch(failed); }
    }
    private final Sdp local = new Sdp() {
        @Override public void onCreateSuccess(SessionDescription d) {
            dispatch(() -> pc.setLocalDescription(new Sdp() {
                @Override public void onSetSuccess() {
                    dispatch(() -> {
                        room.send(json("type","description","pair",pair,"description",
                            json("type", d.type.canonicalForm(),"sdp", d.description)));
                        finish();
                    });
                }
            }, d));
        }
    };

    @Override public void onAddTrack(RtpReceiver receiver, MediaStream[] streams) {
        MediaStreamTrack track = receiver.track();
        if (track instanceof VideoTrack) dispatch(() -> {
            if (remote != null && remote != track && observe != null) remote.removeSink(observe);
            remote = (VideoTrack) track;
            if (watching) watch(true,firstFrame);
        });
    }
    @Override public void onIceCandidate(IceCandidate c) {
        dispatch(() -> room.send(json("type","candidate","pair",pair,"candidate",
            json("sdpMid",c.sdpMid,"sdpMLineIndex",c.sdpMLineIndex,"candidate",c.sdp))));
    }
    @Override public void onRenegotiationNeeded() {
        dispatch(() -> { needsOffer = true; negotiate(); });
    }
    @Override public void onConnectionChange(PeerConnection.PeerConnectionState state) {
        if (state == PeerConnection.PeerConnectionState.FAILED) dispatch(failed);
    }
    @Override public void onDataChannel(DataChannel data) { dispatch(() -> channel = data); }
    @Override public void onIceCandidatesRemoved(IceCandidate[] candidates) {}
    @Override public void onIceConnectionChange(PeerConnection.IceConnectionState state) {}
    @Override public void onIceConnectionReceivingChange(boolean receiving) {}
    @Override public void onIceGatheringChange(PeerConnection.IceGatheringState state) {}
    @Override public void onSignalingChange(PeerConnection.SignalingState state) {}
    @Override public void onAddStream(MediaStream stream) {}
    @Override public void onRemoveStream(MediaStream stream) {}

    void close() {
        closed = true;
        watch(false,null);
        if (channel != null) channel.dispose();
        pc.dispose();
    }
}
