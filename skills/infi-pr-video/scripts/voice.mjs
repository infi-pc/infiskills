// Narration: node voice.mjs [--pr N] [--only sceneId,…] [--fresh]
//
// Synthesizes every line of story.json with ElevenLabs (default model eleven_v4, audio tags) in
// the speaker's voice, with word timings. Voices, model and per-voice settings come from the
// project config (config.mjs; env INFI_PR_VIDEO_VOICE_HOST / _DEV / INFI_PR_VIDEO_TTS_MODEL).
// Lines are cached by (voice, model, settings, text) in $INFI_PR_VIDEO_HOME/tts
// (~/.cache/infi-pr-video/tts), so an update only pays for lines whose text changed.
// The key comes from ELEVENLABS_API_KEY or the repo .env's ELEVENLABS.
import fs from "node:fs";
import path from "node:path";
import {
  args,
  forSpeech,
  hash,
  HOME,
  loadEnv,
  prNumber,
  readStory,
  TTS_MODEL,
  VOICES,
  workdir,
} from "./lib.mjs";

const SETTINGS = { stability: 0.5, similarity_boost: 0.8 };
/** The voice settings a line is spoken with: the defaults, plus its voice's own (config `voices`). */
const settingsFor = (who) => ({ ...SETTINGS, ...VOICES[who]?.settings });
const CACHE = path.join(HOME, "tts");

export function lineKey(line) {
  const voice = VOICES[line.who]?.id;
  if (!voice)
    throw new Error(
      `Unknown speaker "${line.who}" (use ${Object.keys(VOICES).join(" / ")})`,
    );
  return hash(
    JSON.stringify([
      voice,
      TTS_MODEL,
      settingsFor(line.who),
      forSpeech(line.say.trim()),
    ]),
  );
}
export const linePaths = (key) => ({
  mp3: path.join(CACHE, `${key}.mp3`),
  json: path.join(CACHE, `${key}.json`),
});

async function synth(line, key, apiKey) {
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${VOICES[line.who].id}/with-timestamps?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        text: forSpeech(line.say.trim()),
        model_id: TTS_MODEL,
        voice_settings: settingsFor(line.who),
      }),
    },
  );
  if (!res.ok)
    throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`);
  const r = await res.json();
  const a = r.alignment;
  const words = [];
  let cur = "",
    st = 0,
    pe = 0,
    inTag = false;
  const flush = () => {
    if (cur)
      words.push({ word: cur, start: +st.toFixed(3), end: +pe.toFixed(3) });
    cur = "";
  };
  a.characters.forEach((ch, i) => {
    if (ch === "[") return (flush(), (inTag = true));
    if (inTag) return void (ch === "]" && (inTag = false));
    if (/\s/.test(ch)) return flush();
    if (!cur) st = a.character_start_times_seconds[i];
    cur += ch;
    pe = a.character_end_times_seconds[i];
  });
  flush();
  const p = linePaths(key);
  fs.writeFileSync(p.mp3, Buffer.from(r.audio_base64, "base64"));
  fs.writeFileSync(p.json, JSON.stringify(words));
  return words;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = args();
  loadEnv();
  const apiKey = process.env.ELEVENLABS_API_KEY || process.env.ELEVENLABS;
  if (!apiKey)
    throw new Error(
      "No ElevenLabs key: set ELEVENLABS_API_KEY or ELEVENLABS in the repo .env",
    );
  fs.mkdirSync(CACHE, { recursive: true });
  const story = readStory(workdir(prNumber(a)));
  const only = a.only ? String(a.only).split(",") : null;
  const lines = story.scenes
    .filter((s) => !only || only.includes(s.id))
    .flatMap((s) =>
      (s.lines || []).map((l, i) => ({ ...l, ref: `${s.id}#${i + 1}` })),
    );
  for (const l of lines) {
    if (!l.say || !/^\s*\[/.test(l.say))
      console.warn(
        `⚠ ${l.ref}: start every line with an audio tag, e.g. [curious]`,
      );
  }
  const jobs = lines
    .map((l) => ({ l, key: lineKey(l) }))
    .filter(({ key }) => a.fresh || !fs.existsSync(linePaths(key).json));
  console.log(
    `${lines.length} lines, ${lines.length - jobs.length} cached, ${jobs.length} to synthesize`,
  );
  let failed = 0;
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let job; (job = queue.shift()); ) {
        try {
          const words = await synth(job.l, job.key, apiKey);
          console.log(
            `  ✔ ${job.l.ref} ${VOICES[job.l.who].name} ${words.at(-1)?.end.toFixed(1)}s`,
          );
        } catch (e) {
          failed++;
          console.error(`  ✖ ${job.l.ref}: ${e.message}`);
        }
      }
    }),
  );
  process.exit(failed ? 1 : 0);
}
