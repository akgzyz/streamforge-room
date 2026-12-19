package com.zyz.mobile;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import org.junit.Test;
import static org.junit.Assert.*;

public class MediaTest {
    private final ByteBuffer buffer = ByteBuffer.allocateDirect(Pcm.SAMPLES*2).order(ByteOrder.nativeOrder());
    private final short[] apps = {1250,-21000,22000};

    @Test public void onlyAppAudioOverwritesExistingBuffer() {
        while (buffer.hasRemaining()) buffer.putShort((short)2222);
        Pcm.copy(buffer,apps,3);
        assertEquals(1250,buffer.getShort());
        assertEquals(-21000,buffer.getShort());
        assertEquals(22000,buffer.getShort());
    }
    @Test public void fullFramePreservesSamples() {
        short[] pcm = new short[Pcm.SAMPLES];
        for (int i=0; i<pcm.length; i++) pcm[i]=(short)(i*157);
        Pcm.copy(buffer,pcm,pcm.length);
        for (short sample : pcm) assertEquals(sample,buffer.getShort());
    }
    @Test public void silenceAfterStopOrShortRead() {
        Pcm.copy(buffer,apps,3);
        Pcm.copy(buffer,apps,1);
        assertEquals(1250,buffer.getShort());
        while (buffer.hasRemaining()) assertEquals(0,buffer.getShort());
        Pcm.copy(buffer,apps,0);
        while (buffer.hasRemaining()) assertEquals(0,buffer.getShort());
    }
    @Test public void phoneAspectAndMotion() {
        assertEquals(60,StreamFormat.Level.MOTION.fps);
        for (int[] dims : new int[][]{{1080,2400},{2400,1080},{720,1600},{912,1920},{1920,1080},{1080,2520}}) {
            StreamFormat format = new StreamFormat(dims[0],dims[1],StreamFormat.Level.MOTION);
            assertEquals(dims[0],format.width);
            assertEquals(dims[1],format.height);
        }
    }
    @Test public void largeAndOddDimensions() {
        for (int[] dims : new int[][]{{1440,3200},{3200,1440},{2160,3840},{1079,2341},{900,3000}}) {
            StreamFormat f = new StreamFormat(dims[0],dims[1],StreamFormat.Level.MOTION);
            assertEquals(0,(f.width|f.height)&1);
            assertTrue(Math.min(f.width,f.height)<=1080);
            assertTrue(Math.max(f.width,f.height)<=2520);
            assertEquals((double)dims[0]/dims[1],(double)f.width/f.height,0.005);
        }
    }

    @Test public void adaptivePressureAndRecovery() {
        StreamFormat.Policy p=new StreamFormat.Policy(0);
        assertEquals(720,p.current().edge);
        assertEquals(30,p.current().fps);
        assertFalse(p.sample(true,false));
        assertFalse(p.sample(true,false));
        assertTrue(p.sample(true,false));
        assertEquals(480,p.current().edge);
        for (int i=0;i<11;i++) assertFalse(p.sample(false,true));
        assertTrue(p.sample(false,true));
        assertEquals(720,p.current().edge);
        assertEquals(1080,new StreamFormat.Policy(2).current().edge);
        StreamFormat.Policy saver=new StreamFormat.Policy(1);
        for (int i=0;i<40;i++) assertFalse(saver.sample(false,true));
        assertEquals(480,saver.current().edge);
    }

    @Test public void stillImageAndResetDoNotTriggerUpgrade() {
        StreamFormat.Policy p=new StreamFormat.Policy(0);
        java.util.Map<String,Object> s=new java.util.HashMap<>();
        s.put("id","a"); s.put("framesEncoded",40); s.put("totalEncodeTime",0.2);
        s.put("qualityLimitationReason","none"); s.put("framesPerSecond",0);
        for (int i=0;i<50;i++) assertFalse(p.observe(s,s,0));
        assertFalse(p.observe(null,s,3));
        assertFalse(p.observe(s,s,3));
        assertFalse(p.observe(s,s,3));
        assertTrue(p.observe(s,s,3));
    }
    @Test public void privatePlaybackWithoutPhysicalInput() throws Exception {
        java.io.File base=new java.io.File("src/main/java/com/zyz/mobile");
        String activity=new String(java.nio.file.Files.readAllBytes(new java.io.File(base,"MainActivity.java").toPath()),java.nio.charset.StandardCharsets.UTF_8);
        String input=new String(java.nio.file.Files.readAllBytes(new java.io.File(base,"PhoneAudio.java").toPath()),java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(activity.contains("adm.setAudioRecordEnabled(false)"));
        assertTrue(activity.contains("systemSound.setChecked(false)"));
        assertFalse(activity.contains("screen.addSink"));
        assertFalse(input.contains("setAudioSource("));
        assertTrue(input.contains("setAudioPlaybackCaptureConfig("));
        assertTrue(input.contains("excludeUid("));
    }
}
