// Local diagnostic only. Synthetic moving canvas + tone. No session identifiers, SDP or content are saved.
'use strict';
const { chromium } = require('playwright-core');
const { server } = require('../server');
const assert = require('node:assert/strict');
const seconds = Math.max(5, Number(process.argv[2] || 15));
const limited = process.argv.includes('--limit');

async function prepare(page) {
  await page.addInitScript(() => {
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) { super(config); window.connection = this; }
    };
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1280; canvas.height = 720;
      const ctx = canvas.getContext('2d');
      const audio = new AudioContext();
      const destination = audio.createMediaStreamDestination();
      const tone = audio.createOscillator();
      tone.connect(destination); tone.start();
      function move(t) {
        ctx.fillStyle = 'navy'; ctx.fillRect(0,0,1280,720);
        ctx.fillStyle = 'orange'; ctx.fillRect((t/2)%1150,10,120,650);
        ctx.fillText(Math.floor(t),30,40);
        requestAnimationFrame(move);
      }
      move(0);
      window.started = Date.now();
      return new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...destination.stream.getAudioTracks()]);
    };
  });
}

async function sample(page) {
  return page.evaluate(async () => {
    const video = document.querySelector('#stage');
    const quality = video.getVideoPlaybackQuality();
    const report = await window.connection.getStats();
    const entries = [...report.values()];
    const find = (type,kind='video') => entries.find(s=>s.type===type && s.kind===kind);
    const rx = find('inbound-rtp'), tx = find('outbound-rtp'), audio = find('inbound-rtp','audio');
    const transport = entries.find(s=>s.type==='transport');
    const pair = report.get(transport?.selectedCandidatePairId);
    const src = find('media-source');
    const s = rx || tx;
    return {
      track:s?.id, time:performance.now(), width:s?.frameWidth, height:s?.frameHeight,
      sourceFps:src?.framesPerSecond, encoded:tx?.framesEncoded, sent:tx?.framesSent,
      decoded:rx?.framesDecoded, dropped:rx?.framesDropped, freezes:rx?.freezeCount,
      frozenSeconds:rx?.totalFreezesDuration, codeSeconds:tx?.totalEncodeTime ?? rx?.totalDecodeTime,
      bytes:tx?.bytesSent ?? rx?.bytesReceived, audioBytes:audio?.bytesReceived ?? find('outbound-rtp','audio')?.bytesSent,
      energy:audio?.totalAudioEnergy, concealed:audio?.concealedSamples, lost:rx?.packetsLost,
      jitter:rx?.jitter, jitterDelay:rx?.jitterBufferDelay, emitted:rx?.jitterBufferEmittedCount,
      rtt:pair?.currentRoundTripTime ?? find('remote-inbound-rtp')?.roundTripTime,
      reason:tx?.qualityLimitationReason, codec:report.get(s?.codecId)?.mimeType,
      shown:quality.totalVideoFrames-quality.droppedVideoFrames, heap:performance.memory?.usedJSHeapSize
    };
  });
}

function interval(old, current) {
  const duration = (current.time-old.time)/1000;
  if (!(duration > 0) || !current.track || current.track !== old.track) return {};
  const delta = key => {
    const n = current[key]-old[key];
    return Number.isFinite(n) && n>=0 ? n : undefined;
  };
  const rate = (key,scale=1) => delta(key) == null ? undefined : +(delta(key)*scale/duration).toFixed(2);
  return { size:[current.width,current.height], source:current.sourceFps, codec:current.codec, limit:current.reason,
    encoded:rate('encoded'),sent:rate('sent'),decoded:rate('decoded'),shown:rate('shown'),
    videoKbps:rate('bytes',0.008),audioKbps:rate('audioBytes',0.008),audioEnergy:delta('energy'),
    lost:delta('lost'),concealed:delta('concealed'),dropped:delta('dropped'),freezes:delta('freezes'),
    frozenSeconds:delta('frozenSeconds'),codecSeconds:delta('codeSeconds'),jitter:current.jitter,rtt:current.rtt,
    bufferSeconds:delta('emitted') && delta('jitterDelay')!=null ? delta('jitterDelay')/delta('emitted') : undefined,
    heap:current.heap };
}

async function main() {
  const browser = await chromium.launch({channel:process.env.ZYZ_CHANNEL || 'chrome'});
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const a=await browser.newPage(), b=await browser.newPage();
    await Promise.all([a,b].map(prepare));
    await a.goto('http://127.0.0.1:'+server.address().port);
    const enter=async(p,n)=>{await p.fill('#displayNameInput',n);await p.press('#displayNameInput','Enter');};
    await enter(a,'Origem');
    await a.click('#createRoomButton');
    await a.waitForFunction(()=>document.querySelector('#roomStatus').textContent==='Conectado à sala');
    await b.goto(await a.inputValue('#inviteLink'));
    await enter(b,'Destino');
    await a.waitForFunction(()=>window.connection?.connectionState==='connected');
    await b.evaluate(()=>{
      window.changes=0;
      new MutationObserver(m=>window.changes+=m.length).observe(document.querySelector('#stageShell'),
        {subtree:true,childList:true,attributes:true});
    });
    await b.waitForTimeout(2200);
    const idle=await b.evaluate(()=>window.changes);
    await a.click('#shareButton');
    await b.waitForFunction(()=>document.querySelector('video').videoWidth>0 && !document.querySelector('video').paused);
    console.log({idle,firstMs:await b.evaluate(()=>Date.now())-await a.evaluate(()=>window.started)});
    await b.waitForTimeout(1000);
    let previous=await Promise.all([a,b].map(sample));
    for (let elapsed=0;elapsed<seconds;elapsed+=5) {
      if (limited && [5,10].includes(elapsed)) await a.evaluate(async cap=>{
        const sender=window.connection.getSenders().find(s=>s.track?.kind==='video');
        const params=sender.getParameters();
        params.encodings[0].maxBitrate=cap;
        await sender.setParameters(params);
      },elapsed===5?80000:8000000);
      await b.waitForTimeout(5000);
      const current=await Promise.all([a,b].map(sample));
      console.log(JSON.stringify({tx:interval(previous[0],current[0]),rx:interval(previous[1],current[1])}));
      previous=current;
    }
    assert.ok(previous[1].shown>0 && previous[1].energy>0);
  } finally { await browser.close(); server.close(); }
}
main().catch(error=>{console.error(error.name);process.exitCode=1;});
