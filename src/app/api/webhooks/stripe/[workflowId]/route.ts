import prisma from "@/lib/db";
import { sendWorkflowExecution } from "@/inngest/utils";
import { NodeType } from "@/generated/prisma";
import { NextResponse } from "next/server";
import {
  WEBHOOK_RATE_LIMIT,
  verifyStripeSignature,
} from "@/lib/webhook-security";
import { consumeRateLimit } from "@/lib/rate-limit";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ workflowId: string }> },
) {
  try {
    const { workflowId } = await params;

    // The URL is public, so spend the cheap rate-limit check before touching the
    // database for anything else.
    const rateLimit = await consumeRateLimit({
      key: `stripe:${workflowId}`,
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

    // Check if it has a Stripe trigger
    const triggerNode = workflow.nodes.find(
      (node) => node.type === NodeType.STRIPE_TRIGGER,
    );

    if (!triggerNode) {
      return new NextResponse("Workflow does not have a Stripe Trigger", {
        status: 400,
      });
    }

    // Stripe signs the raw request body. Read it as text, verify, and only then
    // parse it, so the bytes that were signed are the bytes that get used.
    const payload = await req.text();

    const signature = verifyStripeSignature({
      payload,
      header: req.headers.get("stripe-signature"),
      secret: process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? "",
    });

    if (!signature.ok) {
      console.warn(
        `[STRIPE_WEBHOOK] rejected a request for ${workflowId}: ${signature.reason}`,
      );
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    let initialData: Record<string, unknown> = {};
    try {
      const body = JSON.parse(payload);
      if (body && typeof body === "object" && !Array.isArray(body)) {
        initialData = body as Record<string, unknown>;
      }
    } catch {
      // A signed request with no JSON body is a valid ping, so run with no data.
    }

    // Send the event the Inngest function actually listens for
    // (see src/inngest/functions.ts, which reads event.data.initialData).
    await sendWorkflowExecution({
      workflowId,
      initialData,
    });

    return NextResponse.json({ success: true, received: true });
  } catch (error) {
    console.error("[STRIPE_WEBHOOK]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
