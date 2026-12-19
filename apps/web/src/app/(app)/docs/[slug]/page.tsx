import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DOCS, getDoc } from "@/components/info/docsContent";
import { cx } from "@/lib/cx";

export const dynamicParams = false;

export function generateStaticParams() {
  return DOCS.map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const doc = getDoc(slug);
  return doc ? { title: doc.title, description: doc.summary } : {};
}

export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const doc = getDoc(slug);
  if (!doc) notFound();
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-8 sm:px-6 lg:grid-cols-[200px_1fr] lg:px-8 lg:py-12">
      <nav aria-label="Documentation" className="lg:sticky lg:top-20 lg:self-start">
        <div className="eyebrow mb-3">Docs</div>
        <ul className="flex gap-1 overflow-x-auto lg:flex-col">
          {DOCS.map((d) => (
            <li key={d.slug} className="shrink-0">
              <Link
                href={`/docs/${d.slug}`}
                aria-current={d.slug === slug ? "page" : undefined}
                className={cx(
                  "flex min-h-[40px] items-center rounded-md px-3 text-sm transition",
                  d.slug === slug ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
                )}
              >
                {d.title}
              </Link>
            </li>
          ))}
          <li className="shrink-0">
            <Link href="/how-it-works" className="flex min-h-[40px] items-center rounded-md px-3 text-sm text-muted hover:text-fg">
              How it works
            </Link>
          </li>
        </ul>
      </nav>
      <article className="min-w-0 max-w-3xl">
        <h1 className="font-display text-5xl leading-tight tracking-tight text-fg">{doc.title}</h1>
        <p className="mt-4 text-lg leading-relaxed text-muted">{doc.summary}</p>
        <div className="mt-10 space-y-12">
          {doc.sections.map((s) => {
            const id = `${doc.slug}-${s.heading.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
            return (
            <section key={s.heading} aria-labelledby={id}>
              <h2 id={id} className="border-b border-border pb-2 text-xl font-semibold text-fg">
                {s.heading}
              </h2>
              <div className="mt-4 space-y-4 text-[15px] leading-relaxed text-muted">{s.body}</div>
            </section>
            );
          })}
        </div>
      </article>
    </div>
  );
}
