import React from 'react';
import { AbsoluteFill, Audio, Composition, Sequence, staticFile, useVideoConfig } from 'remotion';
import { Captions } from './components/Captions';
import { loadFonts } from './fonts';
import { Center } from './scenes/Center';
import { Finale } from './scenes/Finale';
import { Question } from './scenes/Question';
import { Story } from './scenes/Story';
import { FPS, H, W } from './theme';
import { FILM_END, PREVIEW_END, SFX, VOICE } from './timeline';
import { Episode1 } from './series/Ep1';
import { EP1_END } from './series/ep1';

loadFonts();

const Soundtrack: React.FC<{ until: number }> = ({ until }) => {
  const { fps } = useVideoConfig();
  return (
    <>
      {VOICE.filter(v => v.at < until).map(v => (
        <Sequence key={v.id} from={Math.round(v.at * fps)} name={`voice ${v.id}`}>
          <Audio src={staticFile(v.file)} />
        </Sequence>
      ))}
      {SFX.filter(s => s.at < until).map((s, i) => (
        <Sequence key={i} from={Math.round(s.at * fps)} name={`sfx ${s.file}`}>
          <Audio src={staticFile(s.file)} volume={s.volume} />
        </Sequence>
      ))}
    </>
  );
};

export const Preview: React.FC = () => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill style={{ background: '#0D1412' }}>
      <Sequence durationInFrames={Math.round(11.1 * fps)} name="1 · السؤال">
        <Question />
      </Sequence>
      <Sequence from={Math.round(10.4 * fps)} name="2 · أنت مركز أرحامك">
        <AbsoluteFill>
          <Sequence from={-Math.round(10.4 * fps)}>
            <Center />
          </Sequence>
        </AbsoluteFill>
      </Sequence>
      <Captions hide={t => t < 10.9} />
      <Soundtrack until={PREVIEW_END} />
    </AbsoluteFill>
  );
};

// A scene whose code uses absolute film time: mounted from `from` (seconds) to `to`.
const At: React.FC<{ from: number; to: number; name: string; children: React.ReactNode }> = ({ from, to, name, children }) => {
  const { fps } = useVideoConfig();
  const f = Math.round(from * fps);
  return (
    <Sequence from={f} durationInFrames={Math.round((to - from) * fps)} name={name}>
      <Sequence from={-f} layout="none">
        {children}
      </Sequence>
    </Sequence>
  );
};

// Captions repeat the narration except where the same words are already the headline on screen.
const headline = (t: number) =>
  t < 10.9 || t >= 93.4 || (t >= 35.3 && t < 37.6);

export const Film: React.FC = () => (
  <AbsoluteFill style={{ background: '#0D1412' }}>
    <At from={0} to={11.1} name="1 · السؤال"><Question /></At>
    <At from={10.4} to={27.1} name="2 · أنت مركز أرحامك"><Center /></At>
    <At from={27.0} to={93.8} name="3–7 · الأخبار، القريب البعيد، الألعاب، اللقاء، الإحسان"><Story /></At>
    <At from={93.2} to={FILM_END} name="8 · الختام"><Finale /></At>
    <Captions hide={headline} />
    <Soundtrack until={FILM_END} />
  </AbsoluteFill>
);

export const RemotionRoot: React.FC = () => (
  <>
    <Composition id="QurbaAd" component={Film} durationInFrames={Math.round(FILM_END * FPS)} fps={FPS} width={W} height={H} />
    <Composition id="QurbaPreview" component={Preview} durationInFrames={Math.round(PREVIEW_END * FPS)} fps={FPS} width={W} height={H} />
    <Composition id="Series1" component={Episode1} durationInFrames={Math.round(EP1_END * FPS)} fps={FPS} width={W} height={H} />
  </>
);
