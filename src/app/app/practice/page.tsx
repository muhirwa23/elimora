import { PracticeArena } from "@/components/v4/PracticeArena";

export const metadata = { title: "Practice Arena · Algojua" };

export default async function PracticePage({ searchParams }: PageProps<"/app/practice">) {
  const sp = await searchParams;
  const template = typeof sp.template === "string" ? sp.template : undefined;
  const track = typeof sp.track === "string" ? sp.track : undefined;
  return <PracticeArena initialTemplate={template} initialTrack={track} />;
}
