// Generates the static voice-dropdown preview MP3s for the two new Nigerian
// Qwen-Audio-TTS voices (Victor, Bola) — replaces the YarnGPT preview files
// that are no longer used.
//
// Synthesizes directly via the Qwen WebSocket API (same protocol as
// src/routes/api/tts/+server.ts:handleQwen/synthesizeViaWebSocket), strips
// the WAV header to get raw 16-bit PCM, and encodes to MP3 via lamejs —
// matching how the app's own /api/tts/clone preview pipeline ultimately
// produces MP3 previews.
//
// Uses Node's native WebSocket global (undici, Node 22+) — same path the
// app itself uses locally (see connectQwenWebSocket in +server.ts).
//
// NOTE: lamejs's per-module CJS build (src/js/index.js) has a real bug —
// src/js/PsyModel.js references the bare identifier `MPEGMode` without
// requiring it. The app's Vite bundle papers over this via scope hoisting;
// plain `node` throws "MPEGMode is not defined" (and similarly "Lame is not
// defined" elsewhere). lamejs also ships lame.all.js — a single concatenated
// file with every module in one shared function scope, which sidesteps this
// bug entirely (same file the package's own browser example.html uses). We
// load that file via vm and pull out the `lamejs` global it defines.
//
// Output: static/voices/victor.mp3, static/voices/bola.mp3
//
// Run with: node --env-file=.env scripts/generate_nigerian_previews.js
import { writeFile, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const lameAllPath = require.resolve('lamejs/lame.all.js');
const lameAllSrc = await readFile(lameAllPath, 'utf8');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(lameAllSrc, sandbox, { filename: lameAllPath });
const { Mp3Encoder } = sandbox.lamejs;

const QWEN_SPEECH_KEY = process.env.QWEN_SPEECH_KEY;
const WS_ENDPOINT = 'wss://llm-vg2wh1r1rw2th4cy.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/inference';
const SYNTHESIS_MODEL = 'qwen-audio-3.0-tts-flash';

if (!QWEN_SPEECH_KEY) {
  console.error('ERROR: QWEN_SPEECH_KEY not set. Run with: node --env-file=.env scripts/generate_nigerian_previews.js');
  process.exit(1);
}

const VOICES = [
  { key: 'victor', voiceId: 'qwen-audio-3.0-tts-flash-victor-424f1589ce9a4394b716bdee96d7fdaa', text: 'Hello, my name is Victor. Welcome to AudioFlam.' },
  { key: 'bola', voiceId: 'qwen-audio-3.0-tts-flash-bola-82ae3825907941979177b1a592ec8ab3', text: 'Hello, my name is Bola. Welcome to AudioFlam.' },
];

function synthesizeViaWebSocket(voiceId, text) {
  return new Promise((resolve, reject) => {
    const WebSocketCtor = WebSocket; // native global on Node 22+ (undici)
    const ws = new WebSocketCtor(WS_ENDPOINT, { headers: { Authorization: `Bearer ${QWEN_SPEECH_KEY}` } });
    const taskId = crypto.randomUUID();
    const audioChunks = [];
    let settled = false;
    let taskStarted = false;

    const timeoutHandle = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch { /* ignore */ }
      reject(new Error('Qwen synthesis timeout'));
    }, 60000);

    function finish(err, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      try { ws.close(); } catch { /* ignore */ }
      if (err) reject(err); else resolve(result);
    }

    function combineChunks() {
      const totalSize = audioChunks.reduce((sum, c) => sum + c.length, 0);
      const combined = new Uint8Array(totalSize);
      let offset = 0;
      for (const chunk of audioChunks) { combined.set(chunk, offset); offset += chunk.length; }
      return combined;
    }

    function sendRunTask() {
      if (taskStarted) return;
      taskStarted = true;
      ws.send(JSON.stringify({
        header: { action: 'run-task', task_id: taskId, streaming: 'duplex' },
        payload: {
          task_group: 'audio',
          task: 'tts',
          function: 'SpeechSynthesizer',
          model: SYNTHESIS_MODEL,
          parameters: { text_type: 'PlainText', voice: voiceId, format: 'wav', sample_rate: 24000 },
          input: {},
        },
      }));
    }

    ws.addEventListener('open', () => sendRunTask());

    let processingQueue = Promise.resolve();

    ws.addEventListener('message', (event) => {
      if (typeof event.data === 'string') {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        const eventType = msg.header?.event;
        if (eventType === 'task-started') {
          ws.send(JSON.stringify({
            header: { action: 'continue-task', task_id: taskId, streaming: 'duplex' },
            payload: { input: { text } },
          }));
          setTimeout(() => {
            ws.send(JSON.stringify({
              header: { action: 'finish-task', task_id: taskId, streaming: 'duplex' },
              payload: { input: {} },
            }));
          }, 300);
        } else if (eventType === 'task-finished') {
          setTimeout(() => {
            processingQueue.then(() => finish(null, combineChunks()));
          }, 400);
        } else if (eventType === 'task-failed') {
          finish(new Error(`Qwen task-failed: ${JSON.stringify(msg.payload)}`));
        }
      } else {
        const data = event.data;
        processingQueue = processingQueue.then(async () => {
          try {
            if (typeof Blob !== 'undefined' && data instanceof Blob) {
              const buf = await data.arrayBuffer();
              audioChunks.push(new Uint8Array(buf));
            } else {
              audioChunks.push(new Uint8Array(data));
            }
          } catch { /* ignore */ }
        });
      }
    });

    ws.addEventListener('error', () => finish(new Error('Qwen WebSocket connection error')));
    ws.addEventListener('close', () => {
      if (!settled) {
        if (audioChunks.length === 0) finish(new Error('WebSocket closed with no audio data'));
        else finish(null, combineChunks());
      }
    });
  });
}

// Strip 44-byte WAV header, return Int16Array PCM samples
function wavToInt16Pcm(wavBytes) {
  const dataOffset = 44; // standard PCM WAV header size (matches audioPrep.ts writer)
  const pcmBytes = wavBytes.slice(dataOffset);
  const samples = new Int16Array(pcmBytes.length / 2);
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(i * 2, true); // little-endian
  }
  return samples;
}

function encodeInt16PcmToMp3(samples, sampleRate = 24000) {
  // lame.all.js Mp3Encoder API: encodeBuffer(left, right) + flush() —
  // matches the package's own example.html usage, not the per-module
  // CJS build's `.encode()` name used elsewhere in this codebase (e.g.
  // src/lib/server/audioNormalize.ts, which imports the per-module build
  // via the `lamejs` package.json "main" and therefore has `.encode()`).
  const encoder = new Mp3Encoder(1, sampleRate, 128);
  const mp3Chunks = [];
  const chunkSize = 1152;
  for (let i = 0; i < samples.length; i += chunkSize) {
    const chunk = samples.subarray(i, Math.min(i + chunkSize, samples.length));
    const mp3Chunk = encoder.encodeBuffer(chunk, chunk); // mono: same data both channels
    if (mp3Chunk.length > 0) mp3Chunks.push(new Uint8Array(mp3Chunk));
  }
  const finalChunk = encoder.flush();
  if (finalChunk.length > 0) mp3Chunks.push(new Uint8Array(finalChunk));
  const totalLength = mp3Chunks.reduce((acc, c) => acc + c.length, 0);
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const c of mp3Chunks) { combined.set(c, offset); offset += c.length; }
  return combined;
}

async function run() {
  for (const { key, voiceId, text } of VOICES) {
    console.log(`\n[${key}] Synthesizing preview via Qwen WebSocket...`);
    const wavBytes = await synthesizeViaWebSocket(voiceId, text);
    console.log(`[${key}] Received ${wavBytes.length} bytes WAV`);
    const pcm = wavToInt16Pcm(wavBytes);
    const mp3Bytes = encodeInt16PcmToMp3(pcm, 24000);
    const outPath = `static/voices/${key}.mp3`;
    await writeFile(outPath, Buffer.from(mp3Bytes));
    console.log(`[${key}] ✅ Saved ${outPath} (${(mp3Bytes.length / 1024).toFixed(1)} KB)`);
  }
  console.log('\n✅ Nigerian voice previews generated.');
}

run().catch((err) => {
  console.error('❌ Failed:', err.message);
  process.exit(1);
});
