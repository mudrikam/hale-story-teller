// Voice test samples - ONE dedicated line per voice id, never shared.
// Each line is a natural self-introduction: a hello, a little personality,
// and how it feels to be read by them - style woven in, never listed.
// English, warm, human. Adding a voice = add its line here; a voice without
// a line falls back to the generic sample below.

const VOICE_SAMPLES: Record<string, string> = {
  // American English - female
  af_heart: "Hi, I'm Heart. People tell me my voice makes every story feel like home - warm, easy to listen to. Go on, try me with yours.",
  af_bella: "Bella here! I confess, I fall in love with good lines. Hand me a dramatic page and I'll make it sing - that's what everyone says, anyway.",
  af_nicole: "I'm Nicole... I like quiet. If your story whispers more than it shouts, we're going to get along beautifully.",
  af_alloy: "Hello, I'm Alloy. Nothing flashy - just steady, clear, and calm, from the first sentence to the very last. Let's begin?",
  af_aoede: "I'm Aoede. I read with a bit of fire in me - confident, a little warm. Long chapters never tire me out, I promise.",
  af_jessica: "Jessica here. Friendly first, polished second - I like meeting new stories the way people meet new friends.",
  af_kore: "I'm Kore. Fair warning: I read feelings, not just words. If a scene aches, you'll hear it in my voice.",
  af_nova: "Nova here! I bring the energy - every chapter feels like the good part. Shall we turn the page and see?",
  af_river: "I'm River. Calm, clear, unhurried... think of me as the current that carries you through a long night of reading.",
  af_sarah: "Sarah here. I read big scenes the way they deserve - bright and full of confidence. Let's find your story's loudest moment.",
  af_sky: "Sky! Light on my feet, quick to laugh. If your story has sunshine in it, I think it was written for my voice.",
  // American English - male
  am_fenrir: "Fenrir here. Thrillers, chases, dark alleys - that's my home ground. Let's see if your story can keep up.",
  am_michael: "I'm Michael... a little raspy, a little slow, all warmth. The kind of voice for late evenings and long roads.",
  am_adam: "Adam speaking. No theatrics, no hurry - just a story told the way it was written. Shall we?",
  am_echo: "Echo here. When the plot thunders, so do I - deep and powerful, but I'll keep it clear. Ready?",
  am_eric: "I'm Eric. Steady hands, steady voice - your story stays in safe hands with me, start to finish.",
  am_liam: "Liam here. Think of me as a friend reading over your shoulder - warm, easy, no rush at all.",
  am_onyx: "Onyx here. Epics, elegies, endings that matter - they sound right when they rumble a little. Shall we test that?",
  am_puck: "Puck speaking. I never rush a reveal. Slow, deliberate... every pause exactly where it belongs.",
  am_santa: "Ho ho! Santa here. Yes, that Santa - or close enough. Even the darkest mystery sounds a little merrier with me.",
  // British English - female
  bf_alice: "Alice here - a touch of London polish. Elegant, clear... your story deserves a little culture, don't you think?",
  bf_emma: "I'm Emma. Calm, composed, every sentence landing exactly where it should. British by accent, precise by habit.",
  bf_isabella: "Isabella here. Warm, a little lively, with what people call a noble streak - period dramas adore me.",
  bf_lily: "Lily here. Soft, refined, a bit sweet... gentle stories sound gentler still in this voice, I find.",
  // British English - male
  bm_daniel: "Daniel here. Newsroom discipline, storyteller's heart - clear and authoritative, but never cold.",
  bm_fable: "I'm Fable. A storyteller named Fable - it was bound to happen. Deep, dramatic, and entirely at your service.",
  bm_george: "George here. Dignified, steady, a little ceremonial - your saga deserves nothing less.",
  bm_lewis: "Lewis at the page. I pause exactly where the author meant to - thoughtful, clear, and on time.",
}

/** Fallback for a voice without a dedicated line - still unique per voice. */
const GENERIC_SAMPLE = (voice: string) =>
  `Hello! I'm ${voice}, the voice behind your pages. Shall we start reading?`

/** Sample line for a voice test: dedicated if present, fallback otherwise. */
export function sampleForVoice(voice: string): string {
  return VOICE_SAMPLES[voice] ?? GENERIC_SAMPLE(voice)
}
