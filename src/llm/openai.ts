import OpenAI from "openai";
import type { LlmAdapter, StreamReplyRequest, StreamReplyResponse } from "./types.js";

const MAX_TOOL_ROUNDS = 4;

export class OpenAiLlmAdapter implements LlmAdapter {
  readonly providerName: "openai" | "groq";
  readonly modelName: string;
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    modelName: string,
    options: { baseURL?: string; providerName?: "openai" | "groq" } = {},
  ) {
    this.client = new OpenAI({
      apiKey,
      maxRetries: options.providerName === "groq" ? 0 : 1,
      timeout: 15_000,
      ...(options.baseURL ? { baseURL: options.baseURL } : {}),
    });
    this.modelName = modelName;
    this.providerName = options.providerName ?? "openai";
  }

  private createStream(
    model: string,
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
    tools: OpenAI.Chat.Completions.ChatCompletionTool[],
    signal: AbortSignal,
  ) {
    const groqParams: Record<string, unknown> = {};
    let maxCompletionTokens = 420;
    if (this.providerName === "groq") {
      groqParams.frequency_penalty = 0.25;
      if (/qwen3/i.test(model)) {
        groqParams.reasoning_effort = "none";
        groqParams.stop = ["</think>"];
      } else if (/gpt-oss/i.test(model)) {
        groqParams.reasoning_effort = "low";
        maxCompletionTokens = 950;
      }
    }

    return this.client.chat.completions.create(
      {
        model,
        messages,
        ...(tools.length > 0 ? { tools } : {}),
        temperature: 0.65,
        max_completion_tokens: maxCompletionTokens,
        stream: true,
        ...groqParams,
      } as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
      { signal },
    );
  }

  private getGroqCandidates(): string[] {
    if (this.providerName !== "groq") return [this.modelName];
    return [
      ...new Set([
        this.modelName,
        "openai/gpt-oss-20b",
        "openai/gpt-oss-120b",
        "qwen/qwen3.8-27b",
      ]),
    ];
  }

  async streamReply(request: StreamReplyRequest): Promise<StreamReplyResponse> {
    const startTs = Date.now();
    let firstTokenLatencyMs: number | null = null;
    let fullText = "";
    const toolCallsExecuted: string[] = [];

    const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = request.tools.map(
      (tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
        },
      }),
    );

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: "system", content: request.systemPrompt },
      ...request.messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
    ];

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

      const pendingCalls = new Map<
        number,
        { id: string; name: string; argumentsJson: string }
      >();
      let roundText = "";

      try {
        let stream: AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk> | null =
          null;
        let lastErr: unknown = null;
        for (const candidate of this.getGroqCandidates()) {
          try {
            stream = await this.createStream(candidate, messages, tools, request.signal);
            break;
          } catch (err) {
            lastErr = err;
            const status = (err as { status?: number })?.status;
            if (status !== 429 || request.signal.aborted) throw err;
          }
        }
        if (!stream) throw lastErr ?? new Error("All Groq models rate-limited.");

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

          const delta = chunk.choices[0]?.delta;
          if (!delta) continue;

          if (delta.content) {
            if (firstTokenLatencyMs === null) {
              firstTokenLatencyMs = Date.now() - startTs;
            }
            roundText += delta.content;
            fullText += delta.content;
            request.onToken(delta.content);
          }

          if (delta.tool_calls) {
            for (const tc of delta.tool_calls) {
              const existing = pendingCalls.get(tc.index) ?? {
                id: tc.id ?? `call_${round}_${tc.index}`,
                name: "",
                argumentsJson: "",
              };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.name += tc.function.name;
              if (tc.function?.arguments) {
                existing.argumentsJson += tc.function.arguments;
              }
              pendingCalls.set(tc.index, existing);
            }
          }
        }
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

      if (pendingCalls.size === 0) break;

      const callsList = [...pendingCalls.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, call]) => call);

      messages.push({
        role: "assistant",
        content: roundText || null,
        tool_calls: callsList.map((c) => ({
          id: c.id,
          type: "function" as const,
          function: {
            name: c.name,
            arguments: c.argumentsJson || "{}",
          },
        })),
      });

      let stopTurn = false;
      let allSideEffectOnly = true;
      for (const call of callsList) {
        toolCallsExecuted.push(call.name);
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = call.argumentsJson
            ? (JSON.parse(call.argumentsJson) as Record<string, unknown>)
            : {};
        } catch {
          parsedArgs = {};
        }
        const result = await request.executeTool(call.name, parsedArgs);
        if (result.stopTurnAfterTool) stopTurn = true;
        if (!result.sideEffectOnly) allSideEffectOnly = false;
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(result.data),
        });
      }

      if (stopTurn) {
        return {
          fullText,
          aborted: false,
          stoppedByTool: true,
          toolCallsExecuted,
          firstTokenLatencyMs,
        };
      }

      if (allSideEffectOnly && roundText.trim().length > 0) {
        break;
      }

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
