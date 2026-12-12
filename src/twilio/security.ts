import type { IncomingMessage } from "node:http";
import type { Request } from "express";
import twilio from "twilio";
import type { AppConfig } from "../config.js";
import { toWebSocketUrl } from "../config.js";

export function validateTwilioHttpRequest(req: Request, config: AppConfig): boolean {
  if (!config.validateTwilioSignature) return true;
  if (!config.twilioAuthToken) return false;

  const signature = req.header("x-twilio-signature");
  if (!signature) return false;

  const params =
    req.method.toUpperCase() === "POST" && req.body && typeof req.body === "object"
      ? (req.body as Record<string, string>)
      : {};

  const candidateUrls = buildHttpCandidateUrls(req, config);
  return candidateUrls.some((url) =>
    twilio.validateRequest(config.twilioAuthToken, signature, url, params),
  );
}

export function validateTwilioWebSocketUpgrade(
  req: IncomingMessage,
  config: AppConfig,
): { allowed: boolean; isSimulator: boolean; reason?: string } {
  const reqUrl = new URL(req.url || "/ws/conversation-relay", config.publicBaseUrl);
  const isSimulator = reqUrl.searchParams.get("simulator") === "1";

  if (isSimulator) {
    return config.allowLocalSimulator
      ? { allowed: true, isSimulator: true }
      : { allowed: false, isSimulator: true, reason: "Simulator disabled." };
  }

  if (!config.validateTwilioSignature) {
    return { allowed: true, isSimulator: false };
  }

  if (!config.twilioAuthToken) {
    return { allowed: false, isSimulator: false, reason: "Missing TWILIO_AUTH_TOKEN." };
  }

  const sigHeader = req.headers["x-twilio-signature"];
  const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
  if (!signature) {
    return { allowed: false, isSimulator: false, reason: "Missing X-Twilio-Signature." };
  }

  const wsUrl = toWebSocketUrl(config.publicBaseUrl, req.url || "/ws/conversation-relay");
  const httpsUrl = new URL(req.url || "/ws/conversation-relay", config.publicBaseUrl).toString();

  const valid =
    twilio.validateRequest(config.twilioAuthToken, signature, wsUrl, {}) ||
    twilio.validateRequest(config.twilioAuthToken, signature, httpsUrl, {});

  return valid
    ? { allowed: true, isSimulator: false }
    : { allowed: false, isSimulator: false, reason: "Invalid X-Twilio-Signature." };
}

function buildHttpCandidateUrls(req: Request, config: AppConfig): string[] {
  const candidates = new Set<string>();
  candidates.add(new URL(req.originalUrl, config.publicBaseUrl).toString());
  const proto = req.header("x-forwarded-proto") || req.protocol;
  const host = req.header("x-forwarded-host") || req.header("host");
  if (host) {
    candidates.add(`${proto}://${host}${req.originalUrl}`);
  }
  return [...candidates];
}

export function validateOutboundDestination(
  rawPhone: string,
  config: AppConfig,
): { valid: boolean; normalized?: string; error?: string } {
  const cleaned = rawPhone.replace(/[\s\-().]/g, "");
  if (!/^\+\d{10,15}$/.test(cleaned)) {
    return {
      valid: false,
      error: "Phone number must be in E.164 format (for example +14155550199).",
    };
  }
  const matchesPrefix = config.outboundAllowedPrefixes.some((p) => cleaned.startsWith(p));
  if (!matchesPrefix) {
    return {
      valid: false,
      error: `Destination must start with one of: ${config.outboundAllowedPrefixes.join(", ")}.`,
    };
  }
  return { valid: true, normalized: cleaned };
}
