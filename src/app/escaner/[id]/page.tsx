import { notFound } from "next/navigation";
import { ScanResults } from "@/ui/ScanResults";

export default async function ScanPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  return <ScanResults id={id} />;
}
