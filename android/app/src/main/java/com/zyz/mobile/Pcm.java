package com.zyz.mobile;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

final class Pcm {
    static final int RATE = 48000;
    static final int SAMPLES = RATE / 100;

    // WebRTC requests one mono PCM16 frame every 10 ms. Never reuse stale samples.
    static void copy(ByteBuffer out, short[] apps, int count) {
        out.clear();
        out.order(ByteOrder.nativeOrder());
        for (int i=0; i<out.capacity()/2; i++)
            out.putShort(i < count ? apps[i] : (short)0);
        out.rewind();
    }
}
