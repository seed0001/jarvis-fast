# Discord, voice and audio
## Text, channels and guests
src/index.js routes messages and keeps room context for posts it receives. Discord history can include channels and threads visible to the bot. Use moderate read_messages for Discord history beyond what the bot observed. It still depends on server permissions and the messages Discord makes available. Access can differ between the owner and approved guests. src/guests.js and src/tools.js limit guest tools and can ask the owner to approve guest project changes. Untrusted messages from the room are context. src/moderation.js implements channel, member, role and message administration and the configured spam guard.

## Voice input and interruption
src/voice/call.js joins the Discord voice channel and tracks each speaker. It collects speech between pauses and sends qualifying clips to src/voice/hearing.js. Groq Whisper can fall back to local Whisper. A local-first setup keeps transcription on this PC. The wake name and recognized variants let an authorized speaker address the assistant. Other captured lines can become room context. Transcription can mishear names or omit short utterances. Owner speech or a stop request can cut off an active reply or screen action, so check completed steps before claiming an action finished.

## Voice output and transcripts
src/voice/speech.js synthesizes complete sentences and streams or queues them for playback. Voice selection comes from src/self.js and can use Microsoft neural voices or Fish Audio with fallback. src/voice/mixer.js mixes voice over music. The call can post text transcripts independently of the actual audio delivery. The optional face integration uses src/voice/face.js. For debugging, compare hearing events, the turn result, TTS success and call playback.

## Music generation and playback
src/music.js manages the song queue, playlists, library, radio and call playback. The ACE Music runtime under tools/ace-music generates audio locally. Writing the caption and lyrics can use subscription writing. The generator can stream playable audio before the full track is finished. The app can queue finished songs or play the library continuously on radio. The voice mixer lets conversation continue over the song. Check music status for what is queued, generating or playing.
