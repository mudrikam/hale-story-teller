// Voice test samples - ONE dedicated line per voice id, never shared.
// Each line weaves in the voice's actual reading style (traits from the
// Kokoro-82M voice card) so the listener can recognize it instantly.
// English, warm, zero technical wording. Adding a voice = add its line here;
// a voice without a line falls back to the generic sample below.

const VOICE_SAMPLES: Record<string, string> = {
  // American English - female
  af_heart: "Hi, I'm Heart - friendly and expressive, the warm all-rounder. Ready to hear how your story sounds?",
  af_bella: "Bella here - bright, expressive, thoughtful. Give me a dramatic page and watch it come alive!",
  af_nicole: "Nicole here... soft-spoken, elegant, unhurried. Best for stories that whisper instead of shout.",
  af_alloy: "Alloy speaking - calm, clear, professional. Steady from the first line to the last.",
  af_aoede: "Aoede here - warm, energetic, confident. Even long chapters keep their stride with me.",
  af_jessica: "Jessica here - friendly and expressive with a professional polish. Nice to meet your story!",
  af_kore: "Kore here - warm and emotional. I read the feelings between the lines, not just the words.",
  af_nova: "Nova here - energetic, positive, always up for the next chapter. Shall we turn the page?",
  af_river: "River speaking - calm and clear. A steady current for even the longest reading nights.",
  af_sarah: "Sarah here - bright, confident, powerful. Big scenes sound bigger when I read them.",
  af_sky: "Sky here! Energetic and friendly - light on my feet, loud when the story asks for it.",
  // American English - male
  am_fenrir: "Fenrir here - clear, measured, powerful. Built for thrillers with teeth.",
  am_michael: "Michael here... raspy, warm, unhurried. The voice for slow evenings and long roads.",
  am_adam: "Adam speaking - natural, calm, professional. Nothing fancy, just a story told right.",
  am_echo: "Echo here - deep, powerful, clear. When the plot thunders, so do I.",
  am_eric: "Eric here - authoritative and steady. Your story stays in safe, even hands.",
  am_liam: "Liam here - warm, calm, natural. Like a friend reading over your shoulder.",
  am_onyx: "Onyx here - deep and solemn. Epics and elegies sound right in this register.",
  am_puck: "Puck here - slow and methodical. I never rush a reveal, and neither should you.",
  am_santa: "Ho ho! Santa here - energetic, cheerful, enthusiastic. Even mysteries feel merry!",
  // British English - female
  bf_alice: "Alice here - elegant, clear, cultured. A touch of London polish for your pages.",
  bf_emma: "Emma speaking - professional, calm, structured. Every sentence lands where it should.",
  bf_isabella: "Isabella here - warm, lively, with a noble streak. Period dramas love me.",
  bf_lily: "Lily here - refined and sweet. Gentle stories sound gentler still in this voice.",
  // British English - male
  bm_daniel: "Daniel here - clear, professional, authoritative. Newsroom discipline, storyteller heart.",
  bm_fable: "Fable here - powerful, deep, dramatic. A storyteller by name and by trade.",
  bm_george: "George here - dignified, steady, formal. Your saga deserves a little ceremony.",
  bm_lewis: "Lewis here - authoritative, thoughtful, clear. I pause exactly where the author meant to.",
}

/** Fallback for a voice without a dedicated line - still unique per voice. */
const GENERIC_SAMPLE = (voice: string) =>
  `Hello! I'm ${voice}, the voice behind your pages. Shall we start reading?`

/** Sample line for a voice test: dedicated if present, fallback otherwise. */
export function sampleForVoice(voice: string): string {
  return VOICE_SAMPLES[voice] ?? GENERIC_SAMPLE(voice)
}
