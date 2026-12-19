package com.zyz.mobile;

import java.util.*;
import org.webrtc.*;

// Keep WebRTC's software fallback but advertise hardware-backed formats first.
final class MotionEncoders implements VideoEncoderFactory {
    private final DefaultVideoEncoderFactory delegate;
    private final VideoCodecInfo[] codecs;

    MotionEncoders(EglBase.Context context) {
        delegate = new DefaultVideoEncoderFactory(context,true,true);
        Set<VideoCodecInfo> accelerated = new HashSet<>(Arrays.asList(
            new HardwareVideoEncoderFactory(context,true,true).getSupportedCodecs()));
        codecs = delegate.getSupportedCodecs();
        Arrays.sort(codecs, Comparator.comparingInt(codec -> {
            if (!accelerated.contains(codec)) return 3;
            if ("H264".equalsIgnoreCase(codec.name)) return 0;
            if ("VP8".equalsIgnoreCase(codec.name)) return 1;
            return 2;
        }));
    }

    @Override public VideoCodecInfo[] getSupportedCodecs() { return codecs.clone(); }
    @Override public VideoEncoder createEncoder(VideoCodecInfo codec) { return delegate.createEncoder(codec); }
}
