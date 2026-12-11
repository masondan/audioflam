// Nigerian voice enrollment — replaces the retired YarnGPT voices
// (Adaora, Idera, Tayo, Femi) with two Qwen-Audio-TTS voice clones:
//   - Victor (Nigerian male)
//   - Bola (Nigerian female)
//
// YarnGPT voices are no longer usable (licensing issue), so these two
// cloned voices become the new "Nigeria" entries in the voice dropdown,
// in place of the four YarnGPT voices.
//
// Follows the same recipe proven to avoid the Ffion-style reference-audio
// leak bug (see AGENTS.md "Recently Fixed"):
//   - enable_preprocess: true (noise reduction/enhancement/normalization)
//   - enable_volume_normalization: 'false' (explicit string, per docs)
//   - max_prompt_audio_length: 20.0 (both source clips are 11–16s; default
//     cap is only 10s, which would silently truncate preprocessing)
//
// Run with: node --env-file=.env scripts/enroll_nigerian_voices.js
import { AwsClient } from 'aws4fetch';
import { readFile, writeFile } from 'node:fs/promises';

const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, R2_PUBLIC_URL, QWEN_SPEECH_KEY } = process.env;

const client = new AwsClient({
  accessKeyId: R2_ACCESS_KEY_ID,
  secretAccessKey: R2_SECRET_ACCESS_KEY,
  service: 's3',
  region: 'auto',
});

// prefix: alphanumeric only, max 10 chars
const VOICES = [
  { key: 'victor', prefix: 'victor', file: 'static/voice-samples/victor.wav', gender: 'MALE', displayName: 'Victor (Nigeria)' },
  { key: 'bola', prefix: 'bola', file: 'static/voice-samples/bola.wav', gender: 'FEMALE', displayName: 'Bola (Nigeria)' },
];

async function uploadAndEnroll({ key, prefix, file }) {
  const fileBuf = await readFile(file);
  const filename = `${prefix}-prod-${Date.now()}.wav`;
  const endpoint = `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${R2_BUCKET_NAME}/${filename}`;

  console.log(`\n[${key}] Uploading ${file} to R2...`);
  const putRes = await client.fetch(endpoint, {
    method: 'PUT',
    body: fileBuf,
    headers: { 'Content-Type': 'audio/wav' },
  });
  if (!putRes.ok) {
    throw new Error(`[${key}] R2 upload failed: ${putRes.status} ${await putRes.text()}`);
  }

  const publicUrl = `${R2_PUBLIC_URL}/${filename}`;
  await new Promise((r) => setTimeout(r, 300));

  console.log(`[${key}] Enrolling voice (prefix=${prefix}, enable_preprocess=true)...`);
  const enrollRes = await fetch('https://dashscope-intl.aliyuncs.com/api/v1/services/audio/tts/customization', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${QWEN_SPEECH_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'voice-enrollment',
      input: {
        action: 'create_voice',
        target_model: 'qwen-audio-3.0-tts-flash',
        prefix,
        url: publicUrl,
        language_hints: ['en'],
        enable_preprocess: true,
        enable_volume_normalization: 'false',
        max_prompt_audio_length: 20.0,
      },
    }),
  });

  const enrollData = await enrollRes.json();

  // Cleanup R2 object regardless of outcome
  await client.fetch(endpoint, { method: 'DELETE' });

  if (!enrollRes.ok || !enrollData?.output?.voice_id) {
    throw new Error(`[${key}] Enrollment failed: ${JSON.stringify(enrollData)}`);
  }

  console.log(`[${key}] ✅ voice_id: ${enrollData.output.voice_id}`);
  return enrollData.output.voice_id;
}

const results = {};
for (const voice of VOICES) {
  try {
    results[voice.key] = await uploadAndEnroll(voice);
  } catch (err) {
    console.error(err.message);
    results[voice.key] = null;
  }
}

console.log('\n\n=== RESULTS ===');
console.log(JSON.stringify(results, null, 2));

await writeFile('scripts/nigerian_voice_ids.json', JSON.stringify({ ...results, enrolledAt: new Date().toISOString() }, null, 2));
console.log('\nSaved to scripts/nigerian_voice_ids.json');

const failed = Object.entries(results).filter(([, v]) => !v);
if (failed.length > 0) {
  console.error(`\n❌ ${failed.length} voice(s) failed: ${failed.map(([k]) => k).join(', ')}`);
  process.exit(1);
} else {
  console.log('\n✅ Both Nigerian voices enrolled successfully.');
  console.log('\nNOTE: update src/lib/stores.ts (QWEN_NIGERIAN_VOICES) with these voice_ids,');
  console.log('then remove YARNGPT_VOICES from ALL_VOICES.');
}
