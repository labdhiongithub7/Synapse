import prisma from "@/lib/db";
import { sendWorkflowExecution } from "@/inngest/utils";
import { NodeType } from "@/generated/prisma";
import { NextResponse } from "next/server";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ workflowId: string }> }
) {
  try {
    const { workflowId } = await params;
    
    // Find workflow
    const workflow = await prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        nodes: true,
      }
    });

    if (!workflow) {
      return new NextResponse("Workflow not found", { status: 404 });
    }

    // Check if it has a Stripe trigger
    const triggerNode = workflow.nodes.find(
      (node) => node.type === NodeType.STRIPE_TRIGGER
    );

    if (!triggerNode) {
      return new NextResponse("Workflow does not have a Stripe Trigger", { status: 400 });
    }

    // Stripe sends raw JSON. Signature verification is not implemented yet, so this
    // endpoint is currently unauthenticated (see the limitations section in the README).
    let variables: Record<string, unknown> = {};
    try {
      const body = await req.json();
      if (body && typeof body === "object" && !Array.isArray(body)) {
        variables = body as Record<string, unknown>;
      }
    } catch {
      // Body might not be JSON
    }

    // Send the event the Inngest function actually listens for
    // (see src/inngest/functions.ts, which reads event.data.initialData).
    await sendWorkflowExecution({
      workflowId,
      initialData: variables,
    });

    return NextResponse.json({ success: true, received: true });
  } catch (error) {
    console.error("[STRIPE_WEBHOOK]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
