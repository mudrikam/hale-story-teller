// Voice test samples - ONE dedicated line per voice id, never shared.
// Structure of every line: a short self-introduction, then "Here's what I
// sound like as a character voice:" followed by an IN-CHARACTER line in
// quotes - the dialogue written to fit that voice's personality and style.
// English, warm, human. Adding a voice = add its entry here; a voice without
// an entry falls back to the generic sample below.

const VOICE_SAMPLES: Record<string, string> = {
  // American English - female
  af_heart: "Hi, I'm Heart - people say my voice makes every story feel like home. Here's what I sound like as a character voice: \"Come in, take your coat off. Dinner's almost ready, and I want to hear everything.\"",
  af_bella: "Bella here! I fall in love with good lines, fair warning. Here's me as a character: \"You can call it reckless. I call it the only door that was open.\"",
  af_nicole: "I'm Nicole... I like quiet, and stories that whisper more than they shout. As a character, I sound like this: \"...I left the letter on the windowsill. I couldn't make myself read it twice.\"",
  af_alloy: "Hello, I'm Alloy - steady and clear, start to finish. Here's my character voice: \"The report is on your desk. Everything checks out. You have my word.\"",
  af_aoede: "I'm Aoede - a little fire, a lot of stamina; long chapters never tire me. As a character: \"We're not stopping here. Not when we're this close.\"",
  af_jessica: "Jessica here - friendly first, polished second. Here's my character voice: \"Oh, you again. Fine, pull up a chair - but you're buying the coffee.\"",
  af_kore: "I'm Kore. I read feelings, not just words - if a scene aches, you'll hear it. In character, I sound like this: \"Don't apologize. Just... stay, this once.\"",
  af_nova: "Nova here! I bring the energy - every chapter feels like the good part. As a character: \"Guys. GUYS. I found something - you have to see this.\"",
  af_river: "I'm River - calm and clear, a steady current through long nights. My character voice: \"The river doesn't argue. It just goes where it must. So do we.\"",
  af_sarah: "Sarah here - bright and confident, big scenes sound bigger with me. In character: \"Stand up straight. Whatever they say next, we don't flinch.\"",
  af_sky: "Sky! Light on my feet, quick to laugh. Here's me as a character: \"Race you to the roof. Loser tells the story first!\"",
  // American English - male
  am_fenrir: "Fenrir here. Thrillers, chases, dark alleys - my home ground. My character voice: \"Don't turn around. Walk with me, and don't say a word until we're clear.\"",
  am_michael: "I'm Michael... a little raspy, a little slow, all warmth. As a character: \"Sit down, son. That road's been there a hundred years; it'll keep another night.\"",
  am_adam: "Adam speaking. No theatrics, no hurry - just a story told right. My character voice: \"Everyone breathe. We go through this one step at a time.\"",
  am_echo: "Echo here - deep, powerful, clear. When the plot thunders, so do I. As a character: \"They wanted a war. Now they know what one sounds like.\"",
  am_eric: "I'm Eric - steady hands, steady voice, start to finish. In character: \"This is the plan. No improvising. We move at dawn, exactly as written.\"",
  am_liam: "Liam here - a friend reading over your shoulder, warm and unhurried. As a character: \"You did fine today. Better than fine, if you ask me.\"",
  am_onyx: "Onyx here - epics, elegies, endings that matter. My character voice: \"The kingdom did not fall in a day. It fell in silence, one oath at a time.\"",
  am_puck: "Puck speaking. I never rush a reveal - every pause exactly where it belongs. In character: \"Ah. You've finally asked the right question. Now... are you certain you want the answer?\"",
  am_santa: "Ho ho! Santa here - yes, that Santa, or close enough. My character voice: \"Still awake? Good. There's one last gift with your name on it.\"",
  // British English - female
  bf_alice: "Alice here - a touch of London polish, elegant and clear. As a character: \"If you'll excuse me, I have a reputation to maintain and a carriage to catch.\"",
  bf_emma: "I'm Emma - calm, composed, every sentence landing where it should. My character voice: \"The schedule is set. Deviate from it, and we shall both regret it.\"",
  bf_isabella: "Isabella here - warm, lively, with a noble streak; period dramas adore me. In character: \"You forget yourself, sir. Fortunately for you, I never do.\"",
  bf_lily: "Lily here - soft and refined; gentle stories sound gentler still in my voice. As a character: \"I kept the rose from last spring. Pressed, in a book. Silly of me, I suppose.\"",
  // British English - male
  bm_daniel: "Daniel here - newsroom discipline, storyteller's heart. My character voice: \"The facts, plainly: three witnesses, one window, and a lie that doesn't hold.\"",
  bm_fable: "I'm Fable - a storyteller by name and by trade. As a character: \"Long before the dragons left the mountains, there was a boy who spoke to the wind.\"",
  bm_george: "George here - dignified, steady, a little ceremonial. In character: \"Gentlemen. History will record what we do in this room tonight. Let us be worth the ink.\"",
  bm_lewis: "Lewis at the page - I pause exactly where the author meant to. My character voice: \"I've read the file twice. The truth is in there - hiding in the boring parts.\"",
}

/** Fallback for a voice without a dedicated line - still unique per voice. */
const GENERIC_SAMPLE = (voice: string) =>
  `Hello! I'm ${voice}, the voice behind your pages. Here's what I sound like as a character: "Well then... shall we start reading?"`

/** Sample line for a voice test: dedicated if present, fallback otherwise. */
export function sampleForVoice(voice: string): string {
  return VOICE_SAMPLES[voice] ?? GENERIC_SAMPLE(voice)
}
