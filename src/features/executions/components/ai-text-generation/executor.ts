import type { NodeExecutor } from "@/features/executions/types";
import { AiTextGenerationFormValues } from "./dialog";
import { openAiChannel } from "@/inngest/channels/openai";
import { NonRetriableError } from "inngest";
import Handlebars from "handlebars";
import { generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import prisma from "@/lib/db";
import { decrypt } from "@/lib/encryption";
import { CredentialType } from "@/generated/prisma";

const DEFAULT_MODEL = "gpt-4o-mini";

export const aiTextGenerationExecutor: NodeExecutor<
  AiTextGenerationFormValues
> = async ({ data, nodeId, userId, context, step, publish }) => {
  const { variableName, prompt, credentialId } = data;

  await publish(
    openAiChannel().status({
      nodeId,
      status: "loading",
    }),
  );

  try {
    const result = await step.run(`openai-${nodeId}`, async () => {
      if (!prompt) {
        throw new NonRetriableError("AI node: Prompt is required");
      }
      if (!credentialId) {
        throw new NonRetriableError("AI node: Credential is required");
      }
      if (!variableName) {
        throw new NonRetriableError("AI node: Variable name is required");
      }

      // The credential has to belong to the user who owns the run, and it has to
      // be an OpenAI credential. Looking it up by id alone would let a workflow
      // read any other account's stored key.
      const credential = await prisma.credential.findFirst({
        where: {
          id: credentialId,
          userId,
          type: CredentialType.OPENAI,
        },
      });

      if (!credential) {
        throw new NonRetriableError(
          "AI node: Credential not found for this user",
        );
      }

      const apiKey = decrypt(credential.value);

      // Compile template
      const template = Handlebars.compile(prompt);
      const resolvedPrompt = template(context);

      // Optional overrides so the node can talk to any OpenAI-compatible API
      // (Gemini's compatibility endpoint, Groq, OpenRouter) without a code change.
      const baseURL = process.env.OPENAI_BASE_URL?.trim();
      const model = process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL;

      const openai = createOpenAI({
        apiKey,
        ...(baseURL ? { baseURL } : {}),
      });

      // Use the chat completions API rather than the default responses API:
      // every OpenAI-compatible provider implements chat completions, and only
      // OpenAI implements responses.
      const { text } = await generateText({
        model: openai.chat(model),
        prompt: resolvedPrompt,
      });

      return {
        ...context,
        [variableName]: text,
      };
    });

    await publish(
      openAiChannel().status({
        nodeId,
        status: "success",
      }),
    );

    return result;
  } catch (error) {
    await publish(
      openAiChannel().status({
        nodeId,
        status: "error",
      }),
    );
    throw error;
  }
};
