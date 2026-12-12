/**
 * One-command Twilio provisioning for StayRescue:
 *   npm run setup:twilio -- --url https://stay-rescue.onrender.com
 *
 * Creates or updates a dedicated StayRescue TwiML App (pointing to POST {url}/twiml),
 * ensures a Standard WebRTC API Key exists, and writes the SIDs back to .env.
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import twilio from "twilio";

const ENV_PATH = path.resolve(process.cwd(), ".env");
dotenv.config({ path: ENV_PATH });

function upsertEnvValue(envPath: string, key: string, value: string): void {
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  const regex = new RegExp(`^${key}=.*$`, "m");
  const line = `${key}=${value}`;
  const updated = regex.test(existing)
    ? existing.replace(regex, line)
    : `${existing.trimEnd()}\n${line}\n`;
  fs.writeFileSync(envPath, updated, "utf8");
}

async function main(): Promise<void> {
  const urlFlagIdx = process.argv.indexOf("--url");
  const cliUrl =
    urlFlagIdx >= 0 && process.argv[urlFlagIdx + 1]
      ? process.argv[urlFlagIdx + 1].trim().replace(/\/+$/, "")
      : "";

  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const publicBaseUrl =
    cliUrl || process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");

  if (cliUrl && cliUrl.startsWith("https://")) {
    upsertEnvValue(ENV_PATH, "PUBLIC_BASE_URL", cliUrl);
  }

  if (!accountSid || !authToken) {
    console.error("Missing TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN in .env.");
    process.exit(1);
  }

  if (!publicBaseUrl || !publicBaseUrl.startsWith("https://")) {
    console.error(`PUBLIC_BASE_URL must be a public https:// URL (got "${publicBaseUrl || ""}").`);
    process.exit(1);
  }

  const voiceUrl = `${publicBaseUrl}/twiml`;
  const client = twilio(accountSid, authToken);

  let apiKeySid = process.env.TWILIO_API_KEY_SID?.trim() || "";
  let apiKeySecret = process.env.TWILIO_API_KEY_SECRET?.trim() || "";
  if (!apiKeySid || !apiKeySecret) {
    const key = await client.newKeys.create({ friendlyName: "StayRescue WebRTC Key" });
    apiKeySid = key.sid;
    apiKeySecret = key.secret;
    upsertEnvValue(ENV_PATH, "TWILIO_API_KEY_SID", apiKeySid);
    upsertEnvValue(ENV_PATH, "TWILIO_API_KEY_SECRET", apiKeySecret);
    console.log(`Created Standard API Key: ${apiKeySid}`);
  } else {
    console.log(`Using existing API Key: ${apiKeySid}`);
  }

  let twimlAppSid = process.env.TWILIO_TWIML_APP_SID?.trim() || "";
  if (twimlAppSid) {
    await client.applications(twimlAppSid).update({
      friendlyName: "StayRescue Voice Concierge",
      voiceUrl,
      voiceMethod: "POST",
    });
    console.log(`Updated TwiML App ${twimlAppSid} -> ${voiceUrl}`);
  } else {
    const apps = await client.applications.list({
      friendlyName: "StayRescue Voice Concierge",
      limit: 5,
    });
    if (apps[0]) {
      twimlAppSid = apps[0].sid;
      await client.applications(twimlAppSid).update({ voiceUrl, voiceMethod: "POST" });
      console.log(`Updated existing StayRescue TwiML App ${twimlAppSid} -> ${voiceUrl}`);
    } else {
      const app = await client.applications.create({
        friendlyName: "StayRescue Voice Concierge",
        voiceUrl,
        voiceMethod: "POST",
      });
      twimlAppSid = app.sid;
      console.log(`Created new StayRescue TwiML App ${twimlAppSid} -> ${voiceUrl}`);
    }
    upsertEnvValue(ENV_PATH, "TWILIO_TWIML_APP_SID", twimlAppSid);
  }

  console.log("\nStayRescue Twilio setup complete!");
  console.log(`  TWILIO_TWIML_APP_SID = ${twimlAppSid}`);
  console.log(`  Voice Webhook        = POST ${voiceUrl}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
