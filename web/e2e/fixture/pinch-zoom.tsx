import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PinchZoom } from '../..';

// A shared screen on a call, in the kit's zoom: a live video with no size until it plays, drawn from a canvas that stands
// in for the other side's window, 1280 by 720 until Other window makes it 720 by 1280. Single taps are counted in a button
// above it, which a finger can rest on. With ?picture=1 a still picture of the same words, and with ?picture=page that
// picture 300 pixels high in a page that scrolls.

const wide = { width: 1280, height: 720 };
const tall = { width: 720, height: 1280 };

function paint(canvas: HTMLCanvasElement, frame: number) {
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = '#111';
  pen.font = '16px system-ui';
  for (let y = 24; y < canvas.height; y += 24) pen.fillText(`Line ${y / 24}: ordinary text on a shared screen, frame ${frame}`, 16 + ((y / 24) % 4) * 160, y);
}

function Screen() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [taps, setTaps] = useState(0);
  useEffect(() => {
    const source = Object.assign(document.createElement('canvas'), wide);
    canvas.current = source;
    let frame = 0;
    paint(source, frame);
    const drawing = setInterval(() => paint(source, ++frame), 50);
    const stream = source.captureStream(20);
    video.current!.srcObject = stream;
    void video.current!.play().catch(() => undefined);
    return () => {
      clearInterval(drawing);
      for (const track of stream.getTracks()) track.stop();
    };
  }, []);
  const measure = () => setSize({ width: video.current!.videoWidth, height: video.current!.videoHeight });
  return (
    <>
      <PinchZoom width={size.width} height={size.height} onTap={() => setTaps((n) => n + 1)}>
        <video ref={video} muted playsInline onLoadedMetadata={measure} onResize={measure} />
      </PinchZoom>
      <div style={{ position: 'absolute', left: 8, top: 8, display: 'flex', gap: 8 }}>
        <button id="taps" type="button" style={{ minHeight: 44, minWidth: 44 }}>
          {taps}
        </button>
        <button type="button" style={{ minHeight: 44 }} onClick={() => Object.assign(canvas.current!, canvas.current!.width === wide.width ? tall : wide)}>
          Other window
        </button>
      </div>
    </>
  );
}

function Picture() {
  const [src] = useState(() => {
    const source = Object.assign(document.createElement('canvas'), wide);
    paint(source, 0);
    return source.toDataURL();
  });
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <PinchZoom width={size.width} height={size.height}>
      <img src={src} alt="A shared screen" onLoad={(e) => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} />
    </PinchZoom>
  );
}

const picture = new URLSearchParams(location.search).get('picture');
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {picture === 'page' ? (
      <div style={{ height: 3000 }}>
        <div style={{ height: 300, background: '#222' }}>
          <Picture />
        </div>
      </div>
    ) : (
      <div style={{ position: 'fixed', inset: 0, background: '#222' }}>{picture ? <Picture /> : <Screen />}</div>
    )}
  </StrictMode>,
);
