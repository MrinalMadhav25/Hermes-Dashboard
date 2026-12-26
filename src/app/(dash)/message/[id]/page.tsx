import { Suspense } from "react";
import { MessageView } from "@/components/message-view";
import { Spinner } from "@/components/ui";

export default function MessagePage({ params }: PageProps<"/message/[id]">) {
  return (
    <Suspense fallback={<Spinner />}>
      <MessageLoader params={params} />
    </Suspense>
  );
}

async function MessageLoader({ params }: { params: PageProps<"/message/[id]">["params"] }) {
  const { id } = await params;
  return <MessageView key={id} id={id} />;
}
