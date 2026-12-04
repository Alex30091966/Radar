import { notFound } from "next/navigation";
import { Results } from "@/ui/Results";

export default async function SearchPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  return <Results id={id} />;
}
