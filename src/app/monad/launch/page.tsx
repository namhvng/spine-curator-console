import { redirect } from "next/navigation";

// Moved under Vaults; old links keep working.
export default async function Page({ searchParams }: { searchParams: Promise<{ vault?: string }> }) {
  const { vault } = await searchParams;
  redirect(`/monad/vaults/launch${vault ? `?vault=${encodeURIComponent(vault)}` : ""}`);
}
