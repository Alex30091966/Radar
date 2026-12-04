import { notFound } from "next/navigation";
import { BusinessDetail } from "@/ui/BusinessDetail";

export default async function BusinessPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  return <BusinessDetail id={id} />;
}
