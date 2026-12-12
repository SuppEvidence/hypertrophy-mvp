import { clsx } from "clsx";

export function Card({ className, children, id }: { className?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id}
      className={clsx(
        "rounded-2xl border border-white/[0.07] bg-slate-900/[0.65] p-4 sm:p-5",
        className,
      )}
    >
      {children}
    </section>
  );
}
