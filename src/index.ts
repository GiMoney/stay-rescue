import { loadConfig, toWebSocketUrl } from "./config.js";
import { createLlmAdapter } from "./llm/factory.js";
import { createStayRescueServer } from "./server.js";
import { StayRescueStore } from "./storage/store.js";

const config = loadConfig();
const store = new StayRescueStore(config.databasePath);
const llm = createLlmAdapter(config);

const server = createStayRescueServer({ config, store, llm });

server.httpServer.listen(config.port, () => {
  console.log("");
  console.log("  ✦  StayRescue — Zero-Hold 2 AM Hospitality Voice AI Agent");
  console.log("  ──────────────────────────────────────────────────────────");
  console.log(`  Trip Console  : http://localhost:${config.port}`);
  console.log(`  TwiML Webhook : ${config.publicBaseUrl}/twiml`);
  console.log(`  Relay WS URL  : ${toWebSocketUrl(config.publicBaseUrl, "/ws/conversation-relay")}`);
  console.log(`  LLM Engine    : ${llm.providerName} (${llm.modelName})`);
  console.log(`  TTS Provider  : ${config.voices.provider}`);
  console.log(`  Sig Validation: ${config.validateTwilioSignature ? "ENABLED" : "off (local dev)"}`);
  console.log("");
});

async function shutdown(signal: string): Promise<void> {
  console.log(`\nReceived ${signal}, shutting down StayRescue...`);
  await server.close();
  store.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
