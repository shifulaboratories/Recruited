import Link from "next/link";
import { Icon } from "@/components/ui";

/**
 * The one card every error and not-found page uses: what happened in a
 * sentence, what to do next, and (for a failure) the reference that matches
 * the line in instance health, so the owner can find it.
 */
export function Oops({
  title,
  body,
  reference,
  back,
  children,
}: {
  title: string;
  body: React.ReactNode;
  reference?: string;
  back?: { href: string; label: string };
  children?: React.ReactNode;
}) {
  return (
    <div className="card rise max-w-lg p-6 sm:p-8 space-y-3" role="alert">
      <span className="inset grid place-items-center w-10 h-10 text-rt-muted">
        <Icon name="alert" size={18} />
      </span>
      <h1 className="h-section">{title}</h1>
      <div className="text-rt-muted text-[13.5px] space-y-2">{body}</div>
      {(back || children) && (
        <div className="flex flex-wrap gap-2 pt-1">
          {children}
          {back && (
            <Link href={back.href} className="btn">
              {back.label}
            </Link>
          )}
        </div>
      )}
      {reference && <p className="text-[11.5px] text-rt-faint font-mono">Reference {reference}</p>}
    </div>
  );
}
