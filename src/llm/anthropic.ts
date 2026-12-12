import Anthropic from "@anthropic-ai/sdk";
import type { LlmAdapter, StreamReplyRequest, StreamReplyResponse } from "./types.js";

const MAX_TOOL_ROUNDS = 4;

export class AnthropicLlmAdapter implements LlmAdapter {
  readonly providerName = "anthropic" as const;
  readonly modelName: string;
  private readonly client: Anthropic;

  constructor(apiKey: string, modelName: string) {
    this.client = new Anthropic({ apiKey });
    this.modelName = modelName;
  }

  async streamReply(request: StreamReplyRequest): Promise<StreamReplyResponse> {
    const startTs = Date.now();
    let firstTokenLatencyMs: number | null = null;
    let fullText = "";
    const toolCallsExecuted: string[] = [];

    const tools: Anthropic.Tool[] = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }));

    const conversation: Anthropic.MessageParam[] = request.messages.map((m) => ({
      role: m.role,
      content: m.content,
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

      const stream = this.client.messages.stream(
        {
          model: this.modelName,
          max_tokens: 280,
          temperature: 0.65,
          system: request.systemPrompt,
          ...(tools.length > 0 ? { tools } : {}),
          messages: conversation,
        },
        { signal: request.signal },
      );

      let roundText = "";
      stream.on("text", (delta) => {
        if (request.signal.aborted || !delta) return;
        if (firstTokenLatencyMs === null) {
          firstTokenLatencyMs = Date.now() - startTs;
        }
        roundText += delta;
        fullText += delta;
        request.onToken(delta);
      });

      let finalMessage: Anthropic.Message;
      try {
        finalMessage = await stream.finalMessage();
      } catch (err) {
        if (request.signal.aborted) {
          return {
            fullText,
            aborted: true,
            stoppedByTool: false,
            toolCallsExecuted,
            firstTokenLatencyMs,
          };
        }
        throw err;
      }

      const toolUses = finalMessage.content.filter(
        (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
      );
      if (toolUses.length === 0) break;

      conversation.push({ role: "assistant", content: finalMessage.content });
      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      let stopTurn = false;
      let allSideEffectOnly = true;

      for (const use of toolUses) {
        toolCallsExecuted.push(use.name);
        const result = await request.executeTool(
          use.name,
          (use.input ?? {}) as Record<string, unknown>,
        );
        if (result.stopTurnAfterTool) stopTurn = true;
        if (!result.sideEffectOnly) allSideEffectOnly = false;
        toolResults.push({
          type: "tool_result",
          tool_use_id: use.id,
          content: JSON.stringify(result.data),
          is_error: !result.ok,
        });
      }

      conversation.push({ role: "user", content: toolResults });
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
