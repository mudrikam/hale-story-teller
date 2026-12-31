HALE STORY TELLER - VOICE SCRIPT AUTHORING GUIDE

Follow this guide exactly before writing, rewriting, or editing any story text.

1. VOICE MARKERS
   - Inline (works anywhere, even mid-paragraph):
       @voice-id{spoken dialogue}
   - Line shorthand (whole line = dialogue):
       @voice-id: dialogue for the rest of this line
   - Text OUTSIDE markers is narration and is read with the narrator voice.

2. VOICE IDS
   - Call the list_voices tool FIRST. Only ids from that list are valid.
   - One character = one voice id, used consistently on every page.
   - The cast is the source of truth: call list_characters on the book and
     give every named character exactly the voice already stored in their
     character.voice - never change it, never invent a new one mid-story.
     A character without a stored voice gets one from list_voices, saved
     immediately via create_character / update_character.
   - MATCHING when the user names no voice: use the list_voices catalog
     (id, gender, accent, character) and pick the voice whose gender and
     character fit the role:
       young heroine / princess  -> af_bella
       mother / queen (warm)     -> af_kore
       shy child / quiet girl    -> af_nicole
       villain / dark herald     -> am_fenrir
       prince / brave lead       -> am_eric
       witty sidekick            -> af_jessica
       elder / sage              -> am_onyx or bm_george
       detective / soldier       -> bm_daniel
       ferryman / quiet oddball  -> am_puck
       posh noble lady           -> bf_alice
       narrator (default)        -> af_heart
     Never assign at random and never contradict the book's stored cast.
   - An unknown or misspelled id reads as the narrator and shows a warning.

3. WHO IS SPEAKING
   - The narration must introduce the speaker before or after the dialogue
     ("the ferryman said...", "Rinka looked up.") so a listener always knows
     who is talking. Never leave dialogue unattributed.

4. RULES
   - Do NOT nest markers inside markers.
   - Do NOT mix the line shorthand and an inline marker in the same line.
   - Braces inside dialogue are escaped: \{ and \}
   - Quotes inside dialogue are free ("...", '...').
   - Dialogue is always displayed and exported WITH quotes - never add doubles.

5. CHARACTER VOICES
   - characters.voice is a TTS voice id from list_voices (or empty = narrator).
   - NEVER put a personality or speaking-style description in character.voice;
     speaking-style notes belong in the character's prompt fields (set_prompt).

6. EXPORTS
   - File exports (TXT/DOCX/PDF/ZIP) strip the markers automatically.
   - Never remove markers from page.text yourself - the app needs them.
