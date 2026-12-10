import { NonRetriableError } from "inngest";
import { NodeType } from "@/generated/prisma";
import { NodeExecutor } from "../types";
import { manualTriggerExecutor } from "@/features/triggers/components/manual-trigger/executor";
import { httpRequestExecutor } from "../components/http-request/executor";
import { googleFormTriggerExecutor } from "@/features/triggers/components/google-form-trigger/executor";
import { stripeTriggerExecutor } from "@/features/triggers/components/stripe-trigger/executor";
import { discordExecutor } from "../components/discord-message/executor";
import { slackExecutor } from "../components/slack-message/executor";
import { aiTextGenerationExecutor } from "../components/ai-text-generation/executor";

import { waitExecutor } from "../components/wait/executor";
import { telegramMessageExecutor } from "../components/telegram-message/executor";
import { gmailExecutor } from "../components/gmail/executor";

export const executorRegistry: Record<NodeType, NodeExecutor<any>> = {
  [NodeType.INITIAL]: manualTriggerExecutor,
  [NodeType.MANUAL_TRIGGER]: manualTriggerExecutor,
  [NodeType.HTTP_REQUEST]: httpRequestExecutor,
  [NodeType.OPENAI]: aiTextGenerationExecutor,
  [NodeType.GOOGLE_FORM_TRIGGER]: googleFormTriggerExecutor,
  [NodeType.STRIPE_TRIGGER]: stripeTriggerExecutor,
  [NodeType.DISCORD]: discordExecutor,
  [NodeType.SLACK]: slackExecutor,
  // These node types exist in the database schema but have no executor yet. They are
  // not offered in the editor, so a workflow cannot contain one today.
  [NodeType.GEMINI]: async () => {
    throw new NonRetriableError("Gemini nodes are not supported yet");
  },
  [NodeType.ANTHROPIC]: async () => {
    throw new NonRetriableError("Anthropic nodes are not supported yet");
  },
  [NodeType.WAIT]: waitExecutor,
  [NodeType.TELEGRAM]: telegramMessageExecutor,
  [NodeType.GMAIL]: gmailExecutor,
};

export const getExecutor = (type: NodeType): NodeExecutor => {
  const executor = executorRegistry[type];
  if (!executor) {
    throw new Error(`No executor found for node type: ${type}`);
  }

  return executor;
};
