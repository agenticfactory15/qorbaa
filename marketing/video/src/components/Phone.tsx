import React from 'react';
import { C } from '../theme';

// A plain phone frame (no brand) holding a real screen of the app.
export const FRAME = { x: 195, y: 140, w: 690, h: 1400, border: 14, radius: 92 };
export const SCREEN = { x: FRAME.x + FRAME.border, y: FRAME.y + FRAME.border, w: FRAME.w - 2 * FRAME.border, h: FRAME.h - 2 * FRAME.border };

export const Phone: React.FC<{ opacity?: number; scale?: number; children: React.ReactNode }> = ({ opacity = 1, scale = 1, children }) => (
  <div
    style={{
      position: 'absolute', left: FRAME.x, top: FRAME.y, width: FRAME.w, height: FRAME.h, borderRadius: FRAME.radius,
      background: '#0A0E0D', padding: FRAME.border, boxSizing: 'border-box', opacity,
      transform: `scale(${scale})`,
      boxShadow: `0 40px 120px rgba(0,0,0,0.55), 0 0 0 2px ${C.lineDark}`,
    }}
  >
    <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: FRAME.radius - FRAME.border, overflow: 'hidden', background: C.paper }}>
      {children}
    </div>
  </div>
);
