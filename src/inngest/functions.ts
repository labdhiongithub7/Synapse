import { NonRetriableError } from "inngest";
import { inngest } from "./client";
import prisma from "@/lib/db";
import { topologicalSort } from "./utils";
import { ExecutionStatus, NodeType } from "@/generated/prisma";
import type { Prisma } from "@/generated/prisma";
import { getExecutor } from "@/features/executions/lib/executor-registry";
import { httpRequestChannel } from "./channels/http-request";
import { manualTriggerChannel } from "./channels/manual-trigger";
import { googleFormTriggerChannel } from "./channels/google-form-trigger";
import { stripeTriggerChannel } from "./channels/stripe-trigger";
import { openAiChannel } from "./channels/openai";
import { discordChannel } from "./channels/discord";
import { slackChannel } from "./channels/slack";
import { waitChannel } from "./channels/wait";
import { telegramMessageChannel } from "./channels/telegram";
import { gmailChannel } from "./channels/gmail";

// Node context is plain workflow data, but it can hold values JSON cannot store
// (undefined, functions). Round-trip through JSON so a Prisma write never throws.
const toJson = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const errorStack = (error: unknown): string | null =>
  error instanceof Error ? (error.stack ?? null) : null;

export const executeWorkflow = inngest.createFunction(
  {
    id: "execute-workflow",
    retries: process.env.NODE_ENV === "production" ? 3 : 0,
    onFailure: async ({ event }) => {
      const execution = await prisma.execution.update({
        where: { inngestEventId: event.data.event.id },
        data: {
          status: ExecutionStatus.FAILED,
          completedAt: new Date(),
          error: event.data.error.message,
          errorStack: event.data.error.stack,
        },
        select: { id: true },
      });

      // A run can fail outside a node, for example while loading the workflow,
      // so close any step that is still marked as running.
      await prisma.nodeExecution.updateMany({
        where: {
          executionId: execution.id,
          status: ExecutionStatus.RUNNING,
        },
        data: {
          status: ExecutionStatus.FAILED,
          completedAt: new Date(),
          error: event.data.error.message,
          errorStack: event.data.error.stack ?? null,
        },
      });
    },
    triggers: [
      {
        event: "workflows/execute.workflow",
        channels: [
          httpRequestChannel(),
          manualTriggerChannel(),
          googleFormTriggerChannel(),
          stripeTriggerChannel(),
          openAiChannel(),
          discordChannel(),
          slackChannel(),
          waitChannel(),
          telegramMessageChannel(),
          gmailChannel(),
        ],
      },
    ],
  },
  async (ctx) => {
    const { event, step } = ctx;
    // The runtime only injects publish when realtime is available. Without this
    // guard every node executor throws on its first status publish.
    const runtimePublish = (ctx as { publish?: unknown }).publish;
    const publish =
      typeof runtimePublish === "function"
        ? (runtimePublish as (message: unknown) => Promise<void>)
        : async () => {};

    const inngestEventId = event.id;
    const workflowId = event.data.workflowId;

    if (!inngestEventId || !workflowId) {
      throw new NonRetriableError("Event ID or workflow ID is missing");
    }

    const execution = await step.run("create-execution", async () => {
      return prisma.execution.create({
        data: {
          workflowId,
          inngestEventId,
        },
        select: { id: true },
      });
    });

    const sortedNodes = await step.run("prepare-workflow", async () => {
      const workflow = await prisma.workflow.findUniqueOrThrow({
        where: { id: workflowId },
        include: {
          nodes: true,
          connections: true,
        },
      });

      return topologicalSort(workflow.nodes, workflow.connections);
    });

    const userId = await step.run("find-user-id", async () => {
      const workflow = await prisma.workflow.findUniqueOrThrow({
        where: { id: workflowId },
        select: {
          userId: true,
        },
      });

      return workflow.userId;
    });

    // Initialize context with any initial data from the trigger
    let context = event.data.initialData || {};

    // Execute each node, recording one NodeExecution row per step so a finished
    // run can be inspected node by node instead of only as a final output.
    let sequence = 0;

    for (const node of sortedNodes) {
      const nodeExecutionId = await step.run(
        `node-start-${node.id}`,
        async () => {
          const row = await prisma.nodeExecution.create({
            data: {
              executionId: execution.id,
              nodeId: node.id,
              nodeName: node.name,
              nodeType: node.type,
              sequence,
              input: toJson(context),
              startedAt: new Date(),
            },
            select: { id: true },
          });

          return row.id;
        },
      );

      sequence += 1;

      try {
        const executor = getExecutor(node.type as NodeType);
        context = await executor({
          data: node.data as Record<string, unknown>,
          nodeId: node.id,
          userId,
          context,
          step,
          publish,
        });
      } catch (error) {
        await step.run(`node-fail-${node.id}`, async () => {
          await prisma.nodeExecution.update({
            where: { id: nodeExecutionId },
            data: {
              status: ExecutionStatus.FAILED,
              completedAt: new Date(),
              error: errorMessage(error),
              errorStack: errorStack(error),
            },
          });
        });

        throw error;
      }

      const nodeOutput = context;

      await step.run(`node-finish-${node.id}`, async () => {
        await prisma.nodeExecution.update({
          where: { id: nodeExecutionId },
          data: {
            status: ExecutionStatus.SUCCESS,
            completedAt: new Date(),
            output: toJson(nodeOutput),
          },
        });
      });
    }

    await step.run("update-execution", async () => {
      return prisma.execution.update({
        where: { inngestEventId, workflowId },
        data: {
          status: ExecutionStatus.SUCCESS,
          completedAt: new Date(),
          output: context,
        },
      });
    });

    return {
      workflowId,
      result: context,
    };
  },
);
