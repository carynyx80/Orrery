import { IconGitHub } from "@/components/icons";
import { BRAND } from "@/config/brand";

/** Icon button linking to the public source repository (BRAND.socials.github). Renders nothing if unset. */
export function GitHubIconLink({ className = "" }: { className?: string }) {
  if (!BRAND.socials.github) return null;
  return (
    <a
      href={BRAND.socials.github}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={`${BRAND.name} source code on GitHub`}
      title="Source on GitHub"
      className={`inline-flex h-11 w-11 items-center justify-center rounded-md text-muted transition hover:bg-surface-2 hover:text-fg ${className}`}
    >
      <IconGitHub size={18} />
    </a>
  );
}
