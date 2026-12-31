// Short self-introduction samples for the voice test button in Settings.
// Warm, human, zero technical wording - each voice gets a different line via a
// stable hash so repeated tests of the same voice stay consistent.
// English: the app UI is 100% English (user profile rule); Indonesian is for
// the user's story content, not for interface voice samples.

const SAMPLES = [
  "Hi there! I'm the voice that'll walk with you through every page. Which story shall we start with?",
  "Psst... get comfortable. I'll be reading today's story for you.",
  "Every story needs a voice. For your manuscript, let me do the talking.",
  "Hello! One page opens, one world waits. I'm ready when you are.",
  "I'm the voice behind your pages. Secrets, adventures - it all goes through me.",
  "There's a story waiting for you tonight. Relax, I'll read it to the very end.",
  "Let me be the voice for your characters. We can start whenever you're ready.",
  "From the first page to the final line, I'll be here reading along with you.",
  "The best stories begin with the right voice. I hope I'm the right one for you!",
  "Take a breath, open the page. I'm ready to read it all for you.",
]

/** Stable pick: same voice always gets the same sample line. */
export function sampleForVoice(voice: string): string {
  let h = 0
  for (let i = 0; i < voice.length; i++) h = (h * 31 + voice.charCodeAt(i)) >>> 0
  return SAMPLES[h % SAMPLES.length]
}
