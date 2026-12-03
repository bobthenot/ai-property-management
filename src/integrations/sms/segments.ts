/**
 * SMS segment maths. A message that fits the GSM-7 alphabet gets 160
 * characters in one segment (153 per segment when split); anything else
 * (an accented letter outside GSM-7, an emoji) switches the whole message to
 * UCS-2: 70 in one segment, 67 per segment when split.
 */

const GSM_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
  "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXTENDED = "^{}\\[~]|€\f";

const BASIC = new Set(GSM_BASIC);
const EXTENDED = new Set(GSM_EXTENDED);

export type Encoding = "GSM-7" | "UCS-2";

export function encodingOf(text: string): Encoding {
  for (const ch of text) {
    if (!BASIC.has(ch) && !EXTENDED.has(ch)) return "UCS-2";
  }
  return "GSM-7";
}

/** Length in encoding units: GSM-7 septets (extended chars count 2) or UTF-16 code units. */
export function encodedLength(text: string, encoding = encodingOf(text)): number {
  if (encoding === "UCS-2") return text.length;
  let n = 0;
  for (const ch of text) n += EXTENDED.has(ch) ? 2 : 1;
  return n;
}

export interface SegmentInfo {
  encoding: Encoding;
  units: number;
  segments: number;
}

export function countSegments(text: string): SegmentInfo {
  const encoding = encodingOf(text);
  const units = encodedLength(text, encoding);
  const single = encoding === "GSM-7" ? 160 : 70;
  const multi = encoding === "GSM-7" ? 153 : 67;
  const segments = units === 0 ? 1 : units <= single ? 1 : Math.ceil(units / multi);
  return { encoding, units, segments };
}

/**
 * Split a long reply into numbered parts of at most `maxSegmentsPerPart`
 * segments each, breaking at sentence ends, then at spaces, never inside a
 * word unless a single word is longer than a part.
 */
export function splitForSms(text: string, maxSegmentsPerPart = 3): string[] {
  const clean = text.trim();
  if (countSegments(clean).segments <= maxSegmentsPerPart) return [clean];

  const sentences = clean.match(/[^.!?\n]+(?:[.!?]+|\n+|$)\s*/g) ?? [clean];
  // Reserve room for a " (10/10)" suffix.
  const fits = (s: string) => countSegments(`${s} (10/10)`).segments <= maxSegmentsPerPart;

  const parts: string[] = [];
  let current = "";
  const pushPiece = (piece: string) => {
    const candidate = current ? `${current}${piece}` : piece;
    if (fits(candidate.trim())) {
      current = candidate;
      return;
    }
    if (current.trim()) parts.push(current.trim());
    current = "";
    if (fits(piece.trim())) {
      current = piece;
      return;
    }
    // A single sentence too long for one part: split by words.
    for (const word of piece.split(/(\s+)/)) {
      const next = current + word;
      if (fits(next.trim())) {
        current = next;
      } else {
        if (current.trim()) parts.push(current.trim());
        current = word.trimStart();
        // A single word longer than a part: hard split.
        while (!fits(current)) {
          let cut = current.length - 1;
          while (cut > 1 && !fits(current.slice(0, cut))) cut--;
          parts.push(current.slice(0, cut));
          current = current.slice(cut);
        }
      }
    }
  };
  for (const s of sentences) pushPiece(s);
  if (current.trim()) parts.push(current.trim());

  const total = parts.length;
  return parts.map((p, i) => `${p} (${i + 1}/${total})`);
}
