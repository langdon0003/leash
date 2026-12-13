// nexxo-fp: 9cf6523a
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { AgentDetail } from "./agent-detail";

export default function AgentPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <AgentDetail />
    </Suspense>
  );
}
