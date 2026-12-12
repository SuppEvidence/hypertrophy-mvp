export function PageHeader({ title, description }: { title: string; description?: string }) {
  return (
    <header className="min-w-0 px-1 py-1 sm:py-2">
      <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-[1.75rem]">{title}</h1>
      {description ? <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-300">{description}</p> : null}
    </header>
  );
}
