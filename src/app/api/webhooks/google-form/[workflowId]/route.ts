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

    // Check if it has a Google Form trigger
    const triggerNode = workflow.nodes.find(
      (node) => node.type === NodeType.GOOGLE_FORM_TRIGGER
    );

    if (!triggerNode) {
      return new NextResponse("Workflow does not have a Google Form Trigger", { status: 400 });
    }

    // Google Forms posts the response as JSON. Signature verification is not
    // implemented yet, so this endpoint is currently unauthenticated.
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
