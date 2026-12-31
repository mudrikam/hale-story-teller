// Voice test samples - ONE dedicated line per voice id, never shared.
// Warm, human, zero technical wording. English (app UI language).
// Adding a voice = add its line here; a voice without a line falls back to
// the generic sample below (still unique per voice via the name).

const VOICE_SAMPLES: Record<string, string> = {
  af_heart: "Hi, I'm Heart. Every story sounds warmer when it's read with one. Ready to begin?",
  af_alloy: "Alloy here - steady, clear, and always on your page. Shall we find out where this story goes?",
  af_aoede: "Aoede, your narrator. Where words become music, I'm the one reading them aloud.",
  af_bella: "Bella speaking! I promise the drama stays on the page... mostly. Ready for chapter one?",
  af_jessica: "Jessica here. Some voices read stories; mine lives in them. Let's open yours.",
  af_kore: "Kore at your service. Give me a page, and I'll give it a heartbeat.",
  af_nicole: "Nicole here. Quiet stories, loud adventures - I read them all the same, beautifully.",
  af_nova: "Nova, at your service. New chapter, new world - shall we step in together?",
  af_river: "River here. Stories flow best when someone reads them gently. Let's begin?",
  af_sarah: "Sarah speaking. I'll keep your place in the story - you just keep listening.",
  af_sky: "Sky here! Head in the clouds, voice in your book. What are we reading today?",
  am_adam: "Adam here. Deep voice, patient pace - your late-night chapters are in good hands.",
  am_echo: "Echo at the mic. Every line you give me, I'll hand back with feeling.",
  am_eric: "Eric here. Calm on the surface, dramatic when the plot demands it. Ready?",
  am_fenrir: "Fenrir speaking. Dark alleys, big reveals - I was made for pages like yours.",
  am_liam: "Liam here. I'll read it slow where it matters and fast where it races. Deal?",
  am_michael: "Michael at your service. A good story deserves a steady voice - let's test mine.",
  am_onyx: "Onyx here. Some narrators whisper; I rumble. Shall we see how your story sounds?",
  am_puck: "Puck! Mischief optional, enthusiasm guaranteed. Let's bring this story to life.",
  am_santa: "Ho ho - Santa here. Even stories deserve a festive voice once in a while!",
  bf_alice: "Alice here. Crisp pages, clear voice - your readers won't miss a single word.",
  bf_emma: "Emma speaking. I treat every paragraph like it's the best one. Let's find out!",
  bf_isabella: "Isabella here. Give me a scene, and I'll give it warmth. Starting now?",
  bf_lily: "Lily here. Soft voice, sharp instincts - I'll read between your lines too.",
  bm_daniel: "Daniel here. Measured, grounded, dependable - the narrator your plot can lean on.",
  bm_fable: "Fable speaking. A story teller named Fable - it was bound to happen. Shall we?",
  bm_george: "George here. Old-school narrator energy: patient, warm, and always on time.",
  bm_lewis: "Lewis at the page. Give me dialogue, I'll give it weight. Ready when you are.",
}

/** Fallback for a voice without a dedicated line - still unique per voice. */
const GENERIC_SAMPLE = (voice: string) =>
  `Hello! I'm ${voice}, the voice behind your pages. Shall we start reading?`

/** Sample line for a voice test: dedicated if present, fallback otherwise. */
export function sampleForVoice(voice: string): string {
  return VOICE_SAMPLES[voice] ?? GENERIC_SAMPLE(voice)
}
