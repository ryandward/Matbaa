import { RuqaaShaper } from '../otl/shaper';

export interface LoadedFont {
  shaper: RuqaaShaper;
  bytes: ArrayBuffer;
}

/**
 * Fetch the vendored Aref Ruqaa binary once and use it for both panes: the canvas
 * engine parses it via opentype.js, and the same bytes are registered as a FontFace
 * so the eager textarea demonstrates the browser shaping the identical font.
 */
export async function loadRuqaa(): Promise<LoadedFont> {
  const url = `${import.meta.env.BASE_URL}fonts/ArefRuqaa-Regular.ttf`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`font fetch failed: ${res.status} ${res.statusText}`);
  const bytes = await res.arrayBuffer();

  const face = new FontFace('Aref Ruqaa', bytes);
  await face.load();
  document.fonts.add(face);

  return { shaper: RuqaaShaper.fromBytes(bytes), bytes };
}
