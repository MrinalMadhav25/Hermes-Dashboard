import { Suspense } from "react";
import { ComposeForm } from "@/components/compose-form";
import { Spinner } from "@/components/ui";

export default function ComposePage() {
  // ComposeForm reads ?replyTo= / ?ai=, which is request data, so it sits behind Suspense.
  return (
    <Suspense fallback={<Spinner />}>
      <ComposeForm />
    </Suspense>
  );
}
