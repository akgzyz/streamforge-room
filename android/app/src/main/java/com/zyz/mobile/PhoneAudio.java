package com.zyz.mobile;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.*;
import android.media.projection.MediaProjection;
import android.os.Build;
import java.nio.ByteBuffer;
import java.util.concurrent.locks.LockSupport;
import java.util.function.Consumer;
import org.webrtc.audio.JavaAudioDeviceModule;

final class PhoneAudio implements JavaAudioDeviceModule.AudioBufferCallback {
    private final short[] apps = new short[Pcm.SAMPLES];
    private final Consumer<String> warning;
    private AudioRecord playback;
    private long deadline;
    private boolean formatError;
    private int quietFrames;

    PhoneAudio(Consumer<String> warning) { this.warning = warning; }

    synchronized boolean start(Context context, MediaProjection projection) {
        if (projection == null || Build.VERSION.SDK_INT < 29) return false;
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
            return false;
        int channels = AudioFormat.CHANNEL_IN_MONO;
        int encoding = AudioFormat.ENCODING_PCM_16BIT;
        AudioRecord input = null;
        try {
            int min = AudioRecord.getMinBufferSize(Pcm.RATE,channels,encoding);
            if (min <= 0) throw new IllegalStateException("Formato indisponível");
            AudioRecord.Builder builder = new AudioRecord.Builder()
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(Pcm.RATE)
                    .setChannelMask(channels).setEncoding(encoding).build())
                .setBufferSizeInBytes(Math.max(min*2, Pcm.SAMPLES*12));
            builder.setAudioPlaybackCaptureConfig(new AudioPlaybackCaptureConfiguration.Builder(projection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .excludeUid(android.os.Process.myUid()).build());
            input = builder.build();
            input.startRecording();
            if (input.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING)
                throw new IllegalStateException("Fonte de áudio indisponível");
            playback = input;
            quietFrames = 0;
            formatError = false;
            return true;
        } catch (RuntimeException error) {
            if (input != null) input.release();
            warning.accept("Não foi possível capturar o som dos aplicativos.");
            return false;
        }
    }

    synchronized void stop() {
        if (playback != null) playback.release();
        playback = null;
    }

    private int read() {
        if (playback == null) return 0;
        int count = playback.read(apps,0,apps.length,AudioRecord.READ_NON_BLOCKING);
        if (count >= 0) return count;
        stop();
        warning.accept("O Android interrompeu o som dos aplicativos.");
        return 0;
    }

    @Override public long onBuffer(ByteBuffer buffer, int format, int channels, int rate, int bytes, long timestamp) {
        // With the built-in recorder disabled there is no blocking microphone read to pace this thread.
        long now = System.nanoTime();
        if (deadline < now - 10000000L) deadline = now;
        while (deadline > now && !Thread.currentThread().isInterrupted()) {
            LockSupport.parkNanos(deadline - now);
            now = System.nanoTime();
        }
        deadline += 10000000L;
        synchronized (this) {
            if (channels != 1 || rate != Pcm.RATE || format != AudioFormat.ENCODING_PCM_16BIT
                    || buffer.capacity() != Pcm.SAMPLES * 2) {
                if (!formatError) warning.accept("Formato de áudio não suportado neste aparelho.");
                formatError = true;
                Pcm.copy(buffer,apps,0);
                return now;
            }
            int a = read();
            Pcm.copy(buffer,apps,a);
            if (playback != null) {
                boolean audible = false;
                for (int i=0; i<a; i++) if (Math.abs((int)apps[i]) > 8) { audible = true; break; }
                if (audible) quietFrames = 0;
                else if (++quietFrames == 800)
                    warning.accept("Nenhum som interno detectado. O app pode estar em silêncio ou bloquear a captura.");
            }
        }
        return now;
    }
}
