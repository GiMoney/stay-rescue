/**
 * Real-time streaming sanitizer & per-sentence ElevenLabs v4 vocal-direction carrier
 * for Twilio Conversation Relay TTS.
 */

const ONE_SHOT_REACTION_TAGS = new Set([
  "sighs",
  "chuckles",
  "laughs",
  "clears throat",
]);

const ALLOWED_DELIVERY_WORDS = new Set([
  "warmly",
  "warm",
  "calm",
  "calmly",
  "briskly",
  "friendly",
  "reassuring",
  "empathetic",
  "urgent",
  "slowly",
  "slow",
  "low",
  "voice",
  "softly",
  "firmly",
  "relieved",
  "excited",
  "precise",
]);

const ABBREVIATIONS = new Set(["mr", "mrs", "ms", "dr", "st", "ave", "nw", "ne", "sw", "se"]);

export interface SanitizerOptions {
  defaultDeliveryTag?: string;
}

export function isOneShotReactionTag(rawTag: string): boolean {
  return ONE_SHOT_REACTION_TAGS.has(rawTag.trim().toLowerCase());
}

export function isValidDeliveryTag(rawTag: string): boolean {
  const cleaned = rawTag.trim().toLowerCase();
  if (!cleaned || cleaned.length > 36) return false;
  if (cleaned === "neutral" || ONE_SHOT_REACTION_TAGS.has(cleaned)) return false;
  const words = cleaned.split(/[\s,]+/).filter(Boolean);
  if (words.length === 0 || words.length > 4) return false;
  return words.every((w) => ALLOWED_DELIVERY_WORDS.has(w));
}

export class StreamingTokenSanitizer {
  private inThinkBlock = false;
  private pending = "";
  private activeDeliveryTag: string | null;
  private needDeliveryTag: boolean;
  private sawSentenceEnd = false;
  private lastNonSpaceChar = "";
  private currentWord = "";

  constructor(options: SanitizerOptions = {}) {
    const initial = options.defaultDeliveryTag?.trim().toLowerCase() || "";
    this.activeDeliveryTag = initial && isValidDeliveryTag(initial) ? initial : null;
    this.needDeliveryTag = Boolean(this.activeDeliveryTag);
  }

  push(chunk: string): string {
    if (!chunk) return "";
    this.pending += chunk;
    return this.drain(false);
  }

  flush(): string {
    return this.drain(true);
  }

  private drain(final: boolean): string {
    let out = "";

    while (this.pending.length > 0) {
      if (this.inThinkBlock) {
        const closeIdx = this.pending.toLowerCase().indexOf("</think>");
        if (closeIdx === -1) {
          if (final) {
            this.pending = "";
            this.inThinkBlock = false;
          } else if (this.pending.length > 16) {
            this.pending = this.pending.slice(-16);
          }
          break;
        }
        this.pending = this.pending.slice(closeIdx + "</think>".length);
        this.inThinkBlock = false;
        continue;
      }

      const ltIdx = this.pending.indexOf("<");
      const lbIdx = this.pending.indexOf("[");

      let nextIdx = -1;
      let kind: "<" | "[" | null = null;
      if (ltIdx !== -1 && (lbIdx === -1 || ltIdx < lbIdx)) {
        nextIdx = ltIdx;
        kind = "<";
      } else if (lbIdx !== -1) {
        nextIdx = lbIdx;
        kind = "[";
      }

      if (nextIdx === -1) {
        out += this.processPlain(this.pending);
        this.pending = "";
        break;
      }

      if (nextIdx > 0) {
        out += this.processPlain(this.pending.slice(0, nextIdx));
        this.pending = this.pending.slice(nextIdx);
      }

      if (kind === "<") {
        const gtIdx = this.pending.indexOf(">");
        if (gtIdx === -1) {
          if (final || this.pending.length > 64) {
            out += this.processPlain(this.pending.replaceAll("<", ""));
            this.pending = "";
          }
          break;
        }
        const tag = this.pending.slice(0, gtIdx + 1);
        this.pending = this.pending.slice(gtIdx + 1);
        if (/^<think\b/i.test(tag)) {
          this.inThinkBlock = true;
        }
        continue;
      }

      if (kind === "[") {
        const rbIdx = this.pending.indexOf("]");
        if (rbIdx === -1) {
          if (final || this.pending.length > 44) {
            out += this.processPlain(this.pending);
            this.pending = "";
          }
          break;
        }
        const rawTag = this.pending.slice(1, rbIdx).trim().toLowerCase();
        this.pending = this.pending.slice(rbIdx + 1);
        if (isOneShotReactionTag(rawTag)) {
          out += `[${rawTag}]`;
          this.sawSentenceEnd = false;
          this.currentWord = "";
        } else if (isValidDeliveryTag(rawTag)) {
          this.activeDeliveryTag = rawTag;
          this.needDeliveryTag = false;
          this.sawSentenceEnd = false;
          this.currentWord = "";
          out += `[${rawTag}]`;
        }
      }
    }

    return out;
  }

  private processPlain(raw: string): string {
    const cleaned = raw.replace(/\*+/g, "").replace(/\r?\n+/g, " ");
    if (!this.activeDeliveryTag) {
      return cleaned;
    }

    let out = "";
    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      const isSpace = /\s/.test(ch);

      if (this.sawSentenceEnd && isSpace) {
        this.needDeliveryTag = true;
        this.sawSentenceEnd = false;
        this.currentWord = "";
        out += ch;
        continue;
      }

      if (this.sawSentenceEnd && ch === "." && this.lastNonSpaceChar === ".") {
        this.sawSentenceEnd = false;
        out += ch;
        this.lastNonSpaceChar = ch;
        continue;
      }

      if (this.sawSentenceEnd && (ch === "!" || ch === "?" || ch === '"' || ch === "'")) {
        out += ch;
        this.lastNonSpaceChar = ch;
        continue;
      }

      if (this.sawSentenceEnd && !isSpace) {
        this.sawSentenceEnd = false;
      }

      if (this.needDeliveryTag && !isSpace) {
        if (/[A-Za-z0-9"'“‘]/.test(ch)) {
          if (out.length > 0 && !/\s$/.test(out)) {
            out += " ";
          }
          out += `[${this.activeDeliveryTag}] `;
          this.needDeliveryTag = false;
        }
      }

      out += ch;

      if (isSpace) {
        this.currentWord = "";
      } else {
        if (/[A-Za-z]/.test(ch)) {
          this.currentWord += ch;
        } else if (ch === "!" || ch === "?") {
          this.sawSentenceEnd = true;
          this.currentWord = "";
        } else if (ch === ".") {
          if (
            this.lastNonSpaceChar !== "." &&
            !ABBREVIATIONS.has(this.currentWord.toLowerCase())
          ) {
            this.sawSentenceEnd = true;
          } else {
            this.sawSentenceEnd = false;
          }
          this.currentWord = "";
        } else {
          this.currentWord = "";
        }
        this.lastNonSpaceChar = ch;
      }
    }

    return out;
  }
}

export function sanitizeSpokenText(text: string, defaultDeliveryTag?: string): string {
  const s = new StreamingTokenSanitizer({ defaultDeliveryTag });
  return (s.push(text) + s.flush()).replace(/\s{2,}/g, " ").trim();
}

export function formatTextForTranscript(text: string): string {
  return text
    .replace(/\[([^\]]+)\]/g, (full, inner: string) =>
      isOneShotReactionTag(inner) ? full : "",
    )
    .replace(/\s{2,}/g, " ")
    .trim();
}
