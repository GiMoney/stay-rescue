import { GoogleGenAI, Type, type Content, type FunctionDeclaration } from "@google/genai";
import type { LlmAdapter, StreamReplyRequest, StreamReplyResponse } from "./types.js";

const MAX_TOOL_ROUNDS = 4;

function mapJsonType(typeName: string): Type {
  switch (typeName) {
    case "number":
      return Type.NUMBER;
    case "integer":
      return Type.INTEGER;
    case "boolean":
      return Type.BOOLEAN;
    case "array":
      return Type.ARRAY;
    case "object":
      return Type.OBJECT;
    default:
      return Type.STRING;
  }
}

export class GeminiLlmAdapter implements LlmAdapter {
  readonly providerName = "gemini" as const;
  readonly modelName: string;
  private readonly ai: GoogleGenAI;

  constructor(apiKey: string, modelName: string) {
    this.ai = new GoogleGenAI({ apiKey });
    this.modelName = modelName;
  }

  async streamReply(request: StreamReplyRequest): Promise<StreamReplyResponse> {
    const startTs = Date.now();
    let firstTokenLatencyMs: number | null = null;
    let fullText = "";
    const toolCallsExecuted: string[] = [];

    const functionDeclarations: FunctionDeclaration[] = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: {
        type: Type.OBJECT,
        properties: Object.fromEntries(
          Object.entries(tool.inputSchema.properties).map(([key, prop]) => [
            key,
            {
              type: mapJsonType(prop.type),
              description: prop.description,
              ...(prop.enum ? { enum: prop.enum } : {}),
            },
          ]),
        ),
        required: tool.inputSchema.required,
      },
    }));

    const contents: Content[] = request.messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      if (request.signal.aborted) {
        return {
          fullText,
          aborted: true,
          stoppedByTool: false,
          toolCallsExecuted,
          firstTokenLatencyMs,
        };
      }

      const stream = await this.ai.models.generateContentStream({
        model: this.modelName,
        contents,
        config: {
          systemInstruction: request.systemPrompt,
          temperature: 0.65,
          maxOutputTokens: 280,
          ...(functionDeclarations.length > 0
            ? { tools: [{ functionDeclarations }] }
            : {}),
        },
      });

      let roundText = "";
      const collectedCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

      for await (const chunk of stream) {
        if (request.signal.aborted) {
          return {
            fullText,
            aborted: true,
            stoppedByTool: false,
            toolCallsExecuted,
            firstTokenLatencyMs,
          };
        }
        const text = chunk.text;
        if (text) {
          if (firstTokenLatencyMs === null) {
            firstTokenLatencyMs = Date.now() - startTs;
          }
          roundText += text;
          fullText += text;
          request.onToken(text);
        }
        const fnCalls = chunk.functionCalls;
        if (fnCalls && fnCalls.length > 0) {
          for (const fc of fnCalls) {
            if (fc.name) {
              collectedCalls.push({
                name: fc.name,
                args: (fc.args ?? {}) as Record<string, unknown>,
              });
            }
          }
        }
      }

      if (collectedCalls.length === 0) break;

      contents.push({
        role: "model",
        parts: [
          ...(roundText ? [{ text: roundText }] : []),
          ...collectedCalls.map((c) => ({ functionCall: { name: c.name, args: c.args } })),
        ],
      });

      const responseParts: Array<{
        functionResponse: { name: string; response: Record<string, unknown> };
      }> = [];
      let stopTurn = false;
      let allSideEffectOnly = true;

      for (const call of collectedCalls) {
        toolCallsExecuted.push(call.name);
        const result = await request.executeTool(call.name, call.args);
        if (result.stopTurnAfterTool) stopTurn = true;
        if (!result.sideEffectOnly) allSideEffectOnly = false;
        responseParts.push({
          functionResponse: { name: call.name, response: result.data },
        });
      }

      contents.push({ role: "user", parts: responseParts });
      if (stopTurn) {
        return {
          fullText,
          aborted: false,
          stoppedByTool: true,
          toolCallsExecuted,
          firstTokenLatencyMs,
        };
      }
      if (allSideEffectOnly && roundText.trim().length > 0) break;
      if (roundText.length > 0 && !roundText.endsWith(" ")) {
        fullText += " ";
        request.onToken(" ");
      }
    }

    return {
      fullText: fullText.trim(),
      aborted: request.signal.aborted,
      stoppedByTool: false,
      toolCallsExecuted,
      firstTokenLatencyMs,
    };
  }
}
