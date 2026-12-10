import prisma from "@/lib/db";
import { sendWorkflowExecution } from "@/inngest/utils";
import { NodeType } from "@/generated/prisma";
import { NextResponse } from "next/server";
import { WEBHOOK_RATE_LIMIT, safeEqual } from "@/lib/webhook-security";
import { consumeRateLimit } from "@/lib/rate-limit";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ workflowId: string }> },
) {
  try {
    const { workflowId } = await params;

    const rateLimit = await consumeRateLimit({
      key: `google-form:${workflowId}`,
      limit: WEBHOOK_RATE_LIMIT.MAX_REQUESTS,
      windowSeconds: WEBHOOK_RATE_LIMIT.WINDOW_SECONDS,
    });

    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many requests" },
        {
          status: 429,
          headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
        },
      );
    }

    // Find workflow
    const workflow = await prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        nodes: true,
      },
    });

    if (!workflow) {
      return new NextResponse("Workflow not found", { status: 404 });
    }

    // Check if it has a Google Form trigger
    const triggerNode = workflow.nodes.find(
      (node) => node.type === NodeType.GOOGLE_FORM_TRIGGER,
    );

    if (!triggerNode) {
      return new NextResponse("Workflow does not have a Google Form Trigger", {
        status: 400,
      });
    }

    // Google Apps Script cannot sign a payload, so the script sends a shared
    // secret in the x-webhook-secret header instead. The trigger dialog shows
    // where to paste it.
    const expectedSecret = process.env.GOOGLE_FORM_WEBHOOK_SECRET?.trim() ?? "";
    const providedSecret = req.headers.get("x-webhook-secret")?.trim() ?? "";

    if (!expectedSecret) {
      console.warn(
        "[GOOGLE_FORM_WEBHOOK] GOOGLE_FORM_WEBHOOK_SECRET is not set, so requests are rejected",
      );
      return NextResponse.json(
        { error: "Webhook secret is not configured on the server" },
        { status: 401 },
      );
    }

    if (!providedSecret || !safeEqual(providedSecret, expectedSecret)) {
      console.warn(
        `[GOOGLE_FORM_WEBHOOK] rejected a request for ${workflowId}: missing or invalid webhook secret`,
      );
      return NextResponse.json(
        { error: "Invalid webhook secret" },
        { status: 401 },
      );
    }

    // Google Forms posts the response as JSON.
    let variables: Record<string, unknown> = {};
    try {
      const body = await req.json();
      if (body && typeof body === "object" && !Array.isArray(body)) {
        variables = body as Record<string, unknown>;
      }
    } catch {
      // Body might not be JSON or might be empty
    }

    // Send the event the Inngest function actually listens for
    // (see src/inngest/functions.ts, which reads event.data.initialData).
    await sendWorkflowExecution({
      workflowId,
      initialData: variables,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[GOOGLE_FORM_WEBHOOK]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
