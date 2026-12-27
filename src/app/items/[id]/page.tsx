import { AppHeader } from '@/components/AppHeader';
import { ItemDetailView } from '@/components/ItemDetailView';

export default async function ItemDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <div className="min-h-screen bg-slate-50">
      <AppHeader active="items" />
      <main className="mx-auto max-w-2xl px-4 py-5">
        <ItemDetailView id={id} />
      </main>
    </div>
  );
}
