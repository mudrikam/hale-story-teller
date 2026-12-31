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
   - MATCHING when the user names no voice: reason from the list_voices
     catalog and explain your choice in your reply. Weigh in this order:
       1. gender and accent - must match the character as the story
          establishes them
       2. age (young adult / mature adult / senior - a perceptual estimate
          from voice analysis, not an official label) - must match the
          character's apparent age
       3. character traits (warm / energetic / solemn / whisper-like /
          expressive) - must fit the character's temperament
       4. grade - prefer a higher grade for voices that carry long
          dialogue or full chapters
     There are NO preset role-to-voice mappings: judge each character on
     its own traits. usable_as_character_audio=false marks whisper-like
     voices - narration and atmosphere only, never a character's speaking
     voice. Never assign at random and never contradict the book's
     stored cast.
   - An unknown or misspelled id reads as the narrator and shows a warning.
   - ONE VOICE PER SPEAKER PER PAGE: within a single page, no two speakers
     (including the narrator) may share the same voice id - two characters
     sounding identical in one scene is unreadable to the listener. When a
     new character would collide with one already on the page, choose the
     next fitting voice from the catalog (same gender, age, and traits),
     store it on that character, and keep using it afterward.
   - The narrator's ACTIVE voice is returned by list_voices as
     "narrator_voice" (mirrors the app's Settings). It is reserved for
     narration - never assign it to a character.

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
