import { decodeCrosshairShareCode } from 'csgo-sharecode';

// Short form of a CS2 crosshair, enough for the page to draw a preview.
export function crosshairPreview(code) {
  if (typeof code !== 'string' || !/^(CS[A-Za-z0-9]{44}|CSGO(-[A-Za-z0-9]{5}){5})$/.test(code.trim())) return null;
  try {
    const x = decodeCrosshairShareCode(code.trim());
    const outline = x.outlineMode ?? (x.outlineEnabled ? 1 : 0);
    return {
      c: [x.red, x.green, x.blue, x.alpha ?? 255],
      o: outline,
      oc: [x.outlineRed ?? 0, x.outlineGreen ?? 0, x.outlineBlue ?? 0, x.outlineAlpha ?? 255],
      gap: Number(x.gap) || 0,
      len: Math.max(0, Number(x.length) || 0),
      th: Math.max(0, Number(x.thickness) || 0),
      dot: !!x.centerDotEnabled,
      t: !!x.tStyleEnabled,
      sh: x.screenHeight || 1080,
    };
  } catch {
    return null;
  }
}
