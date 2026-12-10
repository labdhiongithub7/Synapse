"use client";

import { ExecutionStatus } from "@/generated/prisma";
import { formatDistanceToNow } from "date-fns";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ClockIcon,
  Loader2Icon,
  XCircleIcon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

export type NodeExecutionRow = {
  id: string;
  nodeId: string;
  nodeName: string;
  nodeType: string;
  status: ExecutionStatus;
  sequence: number;
  input: unknown;
  output: unknown;
  error: string | null;
  errorStack: string | null;
  startedAt: Date | string;
  completedAt: Date | string | null;
};

const statusIcon = (status: ExecutionStatus) => {
  switch (status) {
    case ExecutionStatus.SUCCESS:
      return <CheckCircle2Icon className="size-4 text-green-600" />;
    case ExecutionStatus.FAILED:
      return <XCircleIcon className="size-4 text-red-600" />;
    case ExecutionStatus.RUNNING:
      return <Loader2Icon className="size-4 animate-spin text-blue-600" />;
    default:
      return <ClockIcon className="size-4 text-muted-foreground" />;
  }
};

const durationOf = (row: NodeExecutionRow) => {
  if (!row.completedAt) return null;

  const ms =
    new Date(row.completedAt).getTime() - new Date(row.startedAt).getTime();

  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(2)}s`;
};

const JsonBlock = ({ label, value }: { label: string; value: unknown }) => {
  const [open, setOpen] = useState(false);

  if (value === null || value === undefined) {
    return <p className="text-xs text-muted-foreground">{label}: none</p>;
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs">
          <ChevronDownIcon
            className={`size-3 transition-transform ${open ? "" : "-rotate-90"}`}
          />
          {label}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs font-mono">
          {JSON.stringify(value, null, 2)}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
};

const NodeExecutionItem = ({ row }: { row: NodeExecutionRow }) => {
  const duration = durationOf(row);

  return (
    <div className="rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-6 text-xs text-muted-foreground">
          {row.sequence + 1}
        </span>
        {statusIcon(row.status)}
        <span className="text-sm font-medium">{row.nodeName}</span>
        <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
          {row.nodeType}
        </span>
        {duration ? (
          <span className="text-xs text-muted-foreground">{duration}</span>
        ) : null}
        <span className="ml-auto text-xs text-muted-foreground">
          {formatDistanceToNow(new Date(row.startedAt), { addSuffix: true })}
        </span>
      </div>

      {row.error ? (
        <p className="mt-2 rounded bg-red-50 p-2 text-xs font-mono text-red-800">
          {row.error}
        </p>
      ) : null}

      <div className="mt-2 flex flex-wrap gap-2">
        <JsonBlock label="Input" value={row.input} />
        <JsonBlock label="Output" value={row.output} />
        {row.errorStack ? (
          <JsonBlock label="Stack trace" value={row.errorStack} />
        ) : null}
      </div>
    </div>
  );
};

export const ExecutionNodes = ({ nodes }: { nodes: NodeExecutionRow[] }) => {
  if (nodes.length === 0) {
    return (
      <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
        This run has no recorded steps. Runs created before per-node history was
        added only store the final output.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-muted-foreground">Steps</p>
      {nodes.map((row) => (
        <NodeExecutionItem key={row.id} row={row} />
      ))}
    </div>
  );
};
