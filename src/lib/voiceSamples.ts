// Voice test samples - ONE dedicated entry per voice id, never shared.
// Each entry has two parts:
//   intro - a short self-introduction with the voice's personality,
//   line  - an in-character dialogue line in quotes, written to fit that
//           voice's style (this is what a page would sound like with them
//           as a character voice).
// sampleForVoice() composes them with a FIXED connector so the listener is
// always cued before the dialogue starts. English, warm, human. Adding a
// voice = add its entry here; a voice without an entry falls back below.

const VOICE_SAMPLES: Record<string, { intro: string; line: string }> = {
  // American English - female
  af_heart: {
    intro: "Hi, I'm Heart - people say my voice makes every story feel like home",
    line: "Come in, take your coat off. Dinner's almost ready, and I want to hear everything.",
  },
  af_bella: {
    intro: "Bella here! I fall in love with good lines, fair warning",
    line: "You can call it reckless. I call it the only door that was open.",
  },
  af_nicole: {
    intro: "I'm Nicole... I like quiet, and stories that whisper more than they shout",
    line: "...I left the letter on the windowsill. I couldn't make myself read it twice.",
  },
  af_alloy: {
    intro: "Hello, I'm Alloy - steady and clear, start to finish",
    line: "The report is on your desk. Everything checks out. You have my word.",
  },
  af_aoede: {
    intro: "I'm Aoede - a little fire, a lot of stamina; long chapters never tire me",
    line: "We're not stopping here. Not when we're this close.",
  },
  af_jessica: {
    intro: "Jessica here - friendly first, polished second",
    line: "Oh, you again. Fine, pull up a chair - but you're buying the coffee.",
  },
  af_kore: {
    intro: "I'm Kore. I read feelings, not just words - if a scene aches, you'll hear it",
    line: "Don't apologize. Just... stay, this once.",
  },
  af_nova: {
    intro: "Nova here! I bring the energy - every chapter feels like the good part",
    line: "Guys. GUYS. I found something - you have to see this.",
  },
  af_river: {
    intro: "I'm River - calm and clear, a steady current through long nights",
    line: "The river doesn't argue. It just goes where it must. So do we.",
  },
  af_sarah: {
    intro: "Sarah here - bright and confident; big scenes sound bigger with me",
    line: "Stand up straight. Whatever they say next, we don't flinch.",
  },
  af_sky: {
    intro: "Sky! Light on my feet, quick to laugh",
    line: "Race you to the roof. Loser tells the story first!",
  },
  // American English - male
  am_fenrir: {
    intro: "Fenrir here. Thrillers, chases, dark alleys - my home ground",
    line: "Don't turn around. Walk with me, and don't say a word until we're clear.",
  },
  am_michael: {
    intro: "I'm Michael... a little raspy, a little slow, all warmth",
    line: "Sit down, son. That road's been there a hundred years; it'll keep another night.",
  },
  am_adam: {
    intro: "Adam speaking. No theatrics, no hurry - just a story told right",
    line: "Everyone breathe. We go through this one step at a time.",
  },
  am_echo: {
    intro: "Echo here - deep, powerful, clear. When the plot thunders, so do I",
    line: "They wanted a war. Now they know what one sounds like.",
  },
  am_eric: {
    intro: "I'm Eric - steady hands, steady voice, start to finish",
    line: "This is the plan. No improvising. We move at dawn, exactly as written.",
  },
  am_liam: {
    intro: "Liam here - a friend reading over your shoulder, warm and unhurried",
    line: "You did fine today. Better than fine, if you ask me.",
  },
  am_onyx: {
    intro: "Onyx here - epics, elegies, endings that matter",
    line: "The kingdom did not fall in a day. It fell in silence, one oath at a time.",
  },
  am_puck: {
    intro: "Puck speaking. I never rush a reveal - every pause exactly where it belongs",
    line: "Ah. You've finally asked the right question. Now... are you certain you want the answer?",
  },
  am_santa: {
    intro: "Ho ho! Santa here - yes, that Santa, or close enough",
    line: "Still awake? Good. There's one last gift with your name on it.",
  },
  // British English - female
  bf_alice: {
    intro: "Alice here - a touch of London polish, elegant and clear",
    line: "If you'll excuse me, I have a reputation to maintain and a carriage to catch.",
  },
  bf_emma: {
    intro: "I'm Emma - calm, composed, every sentence landing where it should",
    line: "The schedule is set. Deviate from it, and we shall both regret it.",
  },
  bf_isabella: {
    intro: "Isabella here - warm, a little lively, with a noble streak; period dramas adore me",
    line: "You forget yourself, sir. Fortunately for you, I never do.",
  },
  bf_lily: {
    intro: "Lily here - soft and refined; gentle stories sound gentler still in my voice",
    line: "I kept the rose from last spring. Pressed, in a book. Silly of me, I suppose.",
  },
  // British English - male
  bm_daniel: {
    intro: "Daniel here - newsroom discipline, storyteller's heart",
    line: "The facts, plainly: three witnesses, one window, and a lie that doesn't hold.",
  },
  bm_fable: {
    intro: "I'm Fable - a storyteller by name and by trade",
    line: "Long before the dragons left the mountains, there was a boy who spoke to the wind.",
  },
  bm_george: {
    intro: "George here - dignified, steady, a little ceremonial",
    line: "Gentlemen. History will record what we do in this room tonight. Let us be worth the ink.",
  },
  bm_lewis: {
    intro: "Lewis at the page - I pause exactly where the author meant to",
    line: "I've read the file twice. The truth is in there - hiding in the boring parts.",
  },
}

/** The FIXED connector that cues the listener before the dialogue sample. */
const CONNECTOR = "Now, listen to me as a character voice..."

/** Fallback for a voice without a dedicated entry - still unique per voice. */
const GENERIC_SAMPLE = (voice: string) => ({
  intro: `Hello! I'm ${voice}, the voice behind your pages`,
  line: "Well then... shall we start reading?",
})

/** Sample text for a voice test: intro + connector + in-character dialogue. */
export function sampleForVoice(voice: string): string {
  const { intro, line } = VOICE_SAMPLES[voice] ?? GENERIC_SAMPLE(voice)
  return `${intro}. ${CONNECTOR} "${line}"`
}
