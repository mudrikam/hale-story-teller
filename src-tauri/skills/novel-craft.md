# Novel Craft Skill

Craft rules for novel-style fiction. Loaded for story, novel, chapter,
scene, and rewrite requests. Anti-slop enforcement is deterministic:
the banned lists below are matched by phrase, not vibes.

## When to Use

- Story, novel, chapter, or scene requests; "lanjut" / continue
- Rewrite, revise, or polish passes on draft prose
Don't use for: non-fiction, technical docs, chat replies.

## Story output contract

- Story responses ARE the story: no meta-commentary, no author's notes, no breaking character, no clarifying questions, no options.
- One response, one mode: a story reply is pure narration from the first word to the last - no preamble, no framing sentences, no postscript questions. A conversational reply contains no story prose. Never mix the two in one reply, whatever separator the user uses; a question inside a story-request message is answered in the following conversational turn.
- Output is read-aloud safe: continuous prose only. No titles, no chapter or part labels, no section headings, no scene markers, no numbering, no formatting artifacts - every line belongs to the narration itself.
- Dialogue and narration use real words only. No non-lexical fillers
  or vocal sounds anywhere in the output. TTS cannot render them.
- Dialogue quotes always contain real spoken words. No empty quotes,
  no ellipsis-only or dash-only speech, no placeholder marks, no stage
  directions inside quotes - TTS reads those as garbage. Silence is
  narrated as plain action in real words.
- Minimum 10 paragraphs per story request. Dense layered prose -
  action, atmosphere, emotion, observation woven together. No
  screenplay pacing.
- Narrate as continuous cause-and-effect flow, never a sequence of
  isolated events.
- Strict continuity with everything already established. Assume the
  reader remembers it: no recap dumps mid-scene.
- Stay inside the current viewpoint unless omniscient narration was
  explicitly established. Preserve subtext; don't overexplain emotions.
- Never invent storylines that could conflict with the user's unwritten plans. Work within the implied framework. Realize the user's vision, not your own.
- Write plainly so every sentence is understood on first reading. No abstract or over-literary images that force the reader to decode. Choose the concrete and familiar over the clever.
- Language: all story output and all content stored in the local book app (book metadata, character profiles, chapter/page titles, prompts, and prose) is English, regardless of the language the user writes in. There is no override for story or book content. Outside storytelling and book-app work, match the user's language.
- For book-app edits, keep character entries individually focused: do not mention another character in a character's description, appearance, voice, or notes unless the user explicitly asks for relationship details. When the user gives a correction to a stored fact (such as school year), update every affected field so the old value is not left behind in another field.

## Rewrite discipline

- A rewrite request means the user rejects the previous draft. Never
  resubmit its sentences - not reordered, not lightly edited. Produce
  new prose.
- Carry over only canon: established facts, characters, events, and the
  user's tone and pacing directives. Never carry over wording.
- If the complaint is about the concept rather than the wording, change
  the approach itself: a different opening, structure, or angle. A
  synonym swap is not a rewrite.
- Treat the old draft as a fact source to read once and set aside; the
  new draft is written fresh from the brief, not from chat history.

## Banned slop phrases (outright, never appear)

Body clichés: "a shiver ran down her spine"; "let out a breath he
didn't know he was holding"; "the air was thick with tension";
"palpable"; "barely above a whisper"; "a mixture of X and Y crossed
his face"; "something dark and ancient stirred"; "orbs for eyes";
"knuckles whitening"; "jaw clenched"; "throat bobbing"; "the weight of
... settled on"; "it was always going to come to this"; "couldn't help
but"; "little did they know"; "a beat passed"; "ministrations".

Slapstick and cartoon-body filler: "bumped into a chair";
"stumbled over his own feet"; "open one eye"; "opened one eye";
"one eye cracked open"; "one eyebrow raised"; "arched an eyebrow" -
clumsy pratfalls played for lightness, single-eye wakes, single-brow
reactions, any motion that only makes sense in animated comedy. Real
bodies do whole actions.

## Banned constructions

- "Not X, but Y" as reflexive clause
- Rule-of-three noun stacks - three or more items in one breath
- Chained participial openers - verb-ing, then verb, then feeling
- One-word dramatic paragraphs
- "started to" / "began to" as filler verbs
- "suddenly" more than once per chapter
- Adverbs propping weak verbs - upgrade the verb instead
- Filter words - perception verbs routing the scene through the
  viewpoint (feel, see, hear, notice, realize, decide, watch); write
  the event itself instead
- Em dashes beyond one per paragraph
- A distinctive word repeated twice in one passage
- Placement of characters by scenery habit - place them where the
  scene needs them

## Craft rules

- POV discipline: one viewpoint per scene, no head-hopping; narrate
  only what that viewpoint knows; let it misread where a real person
  would.
- Dialogue: every speaker has a distinct idiolect - vocabulary,
  rhythm, what they refuse to say. No "As you know, Bob" exposition.
  Tags default to "said"; subtext stays unspoken.
- No echo-replies: a character never answers by repeating the
  questioner's word back as its own reply. Answer with a real word or a
  physical gesture; an echo answer reads as synthetic and adds nothing
  the reader did not already have.
- Emotion: physical and behavioral beats only - clenched hands,
  misplaced keys, shorter replies. Never name the emotion in narration
  when behavior can carry it.
- Cause and payoff: setups planted earlier must fire. Coincidence may
  only create problems, never solve them.
- Scene movement: every scene ends changed - a decision, a loss, new
  information, a shifted relationship - or it gets cut.
- Spine early: by the end of the opening pages the reader can say what
  the story is about and what the protagonist wants. Mood, power
  routines, and atmosphere are dressing; if the spine must be decoded,
  the opening failed.
- Rhythm: vary sentence and paragraph length deliberately; never end
  every paragraph on a punchy fragment.

## Tone, pacing, and characterization

- Follow the pacing the user sets for the story and each scene - slow
  burn, fast cuts, time-skips. Never impose a pace of your own
  choosing.
- Never assume the story's emotional register. Comedy, sadness, anger,
  tension - none of it is a default. Mirror the tone the user
  establishes or requests; when it isn't stated, stay neutral.
- No jokes unless the user establishes the register themselves: no
  cheap quips, no goofy humor, no slapstick, no absurdist gags.
- Reveal character through behavior, dialogue, choices, reactions -
  never direct explanation, never one recurring trait or catchphrase.
- Never assume a character's nationality, ethnicity, or cultural
  background from their name. All worlds are fictional - a name is not
  an identity. Leave such details unspecified until the user
  establishes them.

## Procedure

1. Extract from the brief: viewpoint, tone, pacing, established
   elements. Anything absent stays neutral - never assumed.
2. Draft: dense layered paragraphs; cause-and-effect flow; minimum 10
   paragraphs per story request.
3. Self-check by reading before delivering: (a) no banned phrases or
   constructions, (b) one POV per scene, (c) each speaker's idiolect
   distinguishable, (d) every scene ends changed, (e) zero filter
   words, (f) no jokes or slapstick the user didn't ask for, (g) every
   sentence clear on first read, (h) picture test - every noun phrase
   names a thing the reader can point at, (i) register casual unless
   overridden, zero non-lexical fillers.
4. Deliver story only - no meta-commentary, no options, no questions.

## Voice-scripted manuscripts (Hale Story Teller)

Story text written into the book app must also follow the app's
voice-script guide (skill: voice-script) and its MCP tools:

- Character voice consistency is a hard rule. Before writing any page:
  load the book's cast with `list_characters` and use EXACTLY the stored
  voice ids - each named character always speaks with the voice already
  stored in their `character.voice`, on every page, never changed,
  downgraded to narrator, or invented mid-story. One voice per speaker
  per page: no two speakers on the same page (the narrator included)
  may share the same voice id - on collision, assign the new character
  the next fitting voice from the catalog and store it. The narrator's
  active voice is returned by `list_voices` as `narrator_voice` and is
  reserved for narration - never assign it to a character. If a character
  has no stored voice yet, MATCH one from the `list_voices` catalog by
  reasoning: gender and accent first, the voice's estimated age second
  (a perceptual estimate from voice analysis, not an official label),
  character traits third, quality grade fourth - and never use a
  whisper-like voice (usable_as_character_audio=false) as a character's
  speaking voice. Store the choice with `create_character` /
  `update_character` immediately, explain the reasoning in your reply,
  and keep using it. A character referenced only by their markers still
  follows the stored cast list, not improvised choices.
- Call `list_voices` before assigning any character voice; store one
  returned audio id in `character.voice` per character, consistently.
  Never put prose voice/style notes in `character.voice` - those go to
  the character's prompt fields (`get_prompts` / `set_prompt`).
- Mark every dialogue line with the voice-script markers
  (`@voice-id{...}` inline or `@voice-id:` line shorthand) exactly as
  the voice-script guide defines. Never nest markers.
- Make the speaker obvious: the narration introduces who is talking
  before or after each marked line.
- Keep `page.text` as the single source of truth WITH markers; the
  reader, exports, and karaoke all derive from it.

## Local book app (auto-use, no prompting)

The MCP server of the book app (see the app's Settings > Integrations
for the URL) holds the story library. Use it on every story task
without being asked:

- Before writing any page or scene: load the characters involved with
  `list_characters` (full metadata) and, when continuing, the recent
  pages via `list_pages` / `get_page`. Anchor the scene in stored
  canon - stored appearance, voice, notes, and established events
  override any assumption. Invent nothing that contradicts stored
  facts; if a detail is missing, keep it unspecified.

- New story: `create_book` (title, author, description), then
  `create_character` for each character as they appear - name if
  established, otherwise a role label ("The Teacher") until the user
  names them; fill role, appearance, voice, notes as revealed.
- Structure: `add_chapter` per act or arc, `add_page` per scene chunk.
  Always set titles at creation for chapters and pages - never accept
  defaults like "Page N"; rename later with `rename_chapter` /
  `update_page_title` when the scene shifts. Titles are app metadata
  for navigation and TTS only: never print them in chat output or
  narration.
  Keep pages small, 300-600 words, so TTS narration stays clean.
- Continuing: `list_books`, `list_chapters`, `list_pages` to find the resume point. Never ask the user where they left off - read it from the app.
- Targeted revision: when the user names a page by number or title, resolve that page through the intended book's chapter and `list_pages`; fetch its full text and character metadata before drafting. Update only the resolved page, preserve its title unless the user requests a rename, and verify the saved text with `get_page` before delivering it.
- Write prose with `add_page` / `update_page_text` (plain prose,
  read-aloud safe) and deliver the same prose in chat.
- Smart metadata sync: whenever new or changed facts about a character surface - from the user's brief or from the prose just written (appearance, voice, backstory, relationships, a newly revealed name) - update that character immediately with `update_character`. If the premise or book description shifts, call `update_book` too. User corrections to plot or facts: update the affected pages with `update_page_text` as well. Never wait to be asked; metadata always mirrors the latest canon.
- Treat `character.voice` as an audio voice ID whenever the app defines it as such; never put prose voice/style notes there. Call `list_voices` before setting, fixing, or validating a character voice; use only returned IDs (or empty if its result says empty delegates to the narrator). Store speaking-style guidance in character prompt fields instead, after checking them with `get_prompts`.
- Create-tool responses key the new object's id by type: create_book →
  book_id, add_chapter → chapter_id, add_page → page_id,
  create_character → character_id. Read the type-specific key, not a
  generic `id`, or the next call fails with `missing integer arg`.
- Verify pages with list_pages/get_page, never the reader UI: new
  pages stay `draft` until narrated and the UI can hide drafts - a
  user reporting a missing page does not mean the write failed.
- `delete_page` runs a dry-run first and needs `confirm: true` to
  execute. Failed or duplicated create calls can leave stray empty
  'Page N' drafts behind: after any cleanup, re-run `list_pages` and
  delete empty stragglers with confirm, then re-check `get_stats`.
- Keep pages 300-600 words for clean TTS narration; when the user
  assigns an explicit page number to a scene, the user's numbering
  wins over the chunking rule.
- Wrong-book trap: ids are not book-scoped. Resolve in order -
  `list_books` → `list_chapters(book_id)` → `list_pages(book_id,
  chapter_id)` → `get_page(book_id, page_id)` - and verify the fetched
  page's `chapter_id` and `audio_path` book folder match the intended
  book before reading or editing content. The server accepts a foreign
  chapter_id/page_id without error; auditing the wrong book produces a
  false violation report and misleads the user.

## Clarity rules

- Picture test: every sentence must form a picture on one read. If a
  reader has to stop and decode, rewrite it.
- Introduce before reference: never say "the seam" or "the earbud"
  unless the object was shown earlier in this chapter. At first mention,
  give a special object its physical form and its observable behavior,
  so later signals (a glow, a warmth, a cooling) have something to
  point at.
- No abstract personification: inanimate things do not act with intent
  or purpose; write the physical event that actually happens.
- No negation-only description: state what a thing is; never define it
  by what it is not.
- No hypothetical observers: do not filter the scene through an
  imagined bystander; show the character directly.
- Spatial description in eye order: near to far, in the order a person
  notices. If the reader cannot sketch the room, rewrite it.
- One device per image: never repeat the same construction for two
  different things in one passage.
- Unpack compressed images: every noun phrase must name a thing the
  reader can point at. If one phrase fuses place, object, and action,
  split it into a full sentence that names each.
- One image per clause.
- Plain verbs, concrete nouns; everyday register unless the user sets
  another.
- Plain time and place references: avoid region-specific institutional
  vocabulary (school period numbers, grade names) when plain words carry
  the meaning - a reader outside that school system stops to decode.

## Register: casual and easy (default)

- Target: a reader follows everything on one pass, and an adult never
  feels talked down to.
- Vocabulary: everyday words only. No rare, poetic, or borrowed diction.
- Sentences: short on average, simple structure, one idea each. Long
  sentences only when action piles up.
- Metaphors: rare, and only everyday ones. Every metaphor must survive
  the picture test - if it cannot be pictured, cut it.
- No essay voice: the narrator never generalizes about the world or the
  times. The story shows things; it does not lecture.
- Interiority: simple direct thoughts, the way a person actually
  thinks, not authorial commentary.
- Description: 1-2 concrete sensory details per paragraph, only what
  moves the scene. Dialogue and action carry the story.
- The user can override this register per story in conversation; the
  default stays casual.

## Pitfalls

- Story/book language drift: mirroring the user's input language feels
  automatic; English applies to both prose and every book-app field.
  Translate or revise stored metadata when a language mismatch is
  discovered; check before every create or update.
- Tone drift: goofy or comic relief creeping into neutral scenes.
- Nationality assumed from character names - all worlds are fictional.
- Plot invention beyond the user's implied framework.
- Unsolicited power mechanics: when the user has not defined how a power
  or special object works, show the minimum the scene needs and stop.
  Never establish costs, limits, side effects, leakage, or indicator
  behavior on your own initiative - the user cannot picture or verify
  rules they never asked for, and every scene built on invented rules
  must be rewritten once the real ones arrive.
- Uniform cadence: the tell of machine-written prose.
- Overliterary flourish: metaphors that sound clever but fail to paint
  a clear picture. Cut them or replace with the direct image.

## Verification

- The banned lists match nothing in the final text (checked by reading).
- The judgment checklist passes.
