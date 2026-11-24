# قُربى marketing film: «الدم يجمعنا... وقُربى تقرّبنا»

A 108-second vertical film (1080×1920, 30 fps, H.264 MP4) built with Remotion. The narration is by ElevenLabs. There is **no music**: only the voice, light sound effects and silences.

## What is where

| Path | What |
|---|---|
| `src/timeline.ts` | **Every timing in the film**: voice clips (start time, measured phrase cues used for captions and the SRT) and sound effects. Change a timing here, not in the scenes. |
| `src/scenes/Question.tsx` | 1 · «ممكن الدم يصير موية؟» → «أكيد لا!» → the circles become the mark (0–11 s) |
| `src/scenes/Center.tsx` | 2 · «أنت مركز أرحامك»: counted tree → rings of the mark → «أنت» → the real tree screen (10–27 s) |
| `src/scenes/Story.tsx` | 3–7 · group chats → one feed, the distant cousin, games, gathering, Ihsan (27–94 s) |
| `src/scenes/Finale.tsx` | 8 · «اعرفهم. قرّبهم. كن عونًا لهم.» → logo → invitation (93–108 s) |
| `src/components/Mark.tsx` | The official mark drawn from its own geometry (`design-system/logos/qurba-mark*.svg`), so its arcs can animate |
| `src/components/Screens.tsx` | Real app screens inside the phone, highlights, and the film's labels (kept outside the app's screen) |
| `capture/` | `cast.mjs` holds the invented family (D-057: no real people). `shoot.mjs` renders the real web app (`apps/web/dist`) in Chromium with every `/api` call answered from `cast.mjs`, and saves `public/screens/*.png`. |
| `public/voice/v01–v20.mp3` | The chosen ElevenLabs takes (voice «Mansour – Saudi, Natural and Expressive», model eleven_v4) |
| `public/sfx/` | Heartbeat, connection pop, notification and success (ElevenLabs sound effects), and a whoosh made from filtered noise |
| `scripts/make-srt.py` | Writes `out/qurba-ad.ar.srt` from the same cues |

## Commands

```bash
cd marketing/video
npm install
npx remotion studio                       # edit and preview
npx remotion render QurbaAd out/qurba-ad.mp4 --browser-executable=/opt/pw-browsers/chromium
npx remotion render QurbaPreview out/qurba-preview-28s.mp4 --browser-executable=/opt/pw-browsers/chromium
python3 scripts/make-srt.py               # Arabic subtitles

# Re-capture app screens after UI changes (build the web app first):
(cd ../../apps/web && npx vite build)
PLAYWRIGHT_PATH=$(node -e "console.log(require.resolve('playwright'))") node capture/shoot.mjs   # or name shots: tree feed ...
```

`--browser-executable` is only needed in environments without Remotion's own Chrome.

## To change the narration

Generate a new take in ElevenLabs (the flow «قُربى — إعلان «الدم يجمعنا»» holds every take), save it over `public/voice/vNN.mp3`, measure its pauses (`ffmpeg -i vNN.mp3 -af silencedetect=noise=-38dB:d=0.18 -f null -`), and update that clip's duration and cues in `src/timeline.ts`.
