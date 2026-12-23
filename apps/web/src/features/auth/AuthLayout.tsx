import { CheckCircle2 } from 'lucide-react';
import { m } from 'framer-motion';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Logo } from '@/components/brand/Logo';
import { ThemeToggle } from '@/components/theme/ThemeToggle';

const POINTS = [
  'Client notes, screenshots and voice become clear requests',
  'Every commit and pull request links back to its request',
  'Clients see live progress, never your code or budget notes',
];

/** Two columns on desktop (story + form), a single focused column on phones and tablets. */
export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden overflow-hidden bg-primary p-10 text-primary-foreground lg:flex lg:flex-col lg:justify-between">
        <div
          className="pointer-events-none absolute -top-32 -right-32 size-96 rounded-full bg-white/10 blur-3xl"
          aria-hidden="true"
        />
        <Link to="/" className="relative w-fit rounded-md focus-visible:outline-white">
          <Logo className="[&_rect]:fill-white [&_path:first-child]:text-primary" />
        </Link>
        <div className="relative space-y-6">
          <h2 className="max-w-md text-3xl font-semibold tracking-tight text-balance">
            Client feedback in. Proof of progress out.
          </h2>
          <ul className="space-y-3">
            {POINTS.map((point) => (
              <li key={point} className="flex items-start gap-3 text-primary-foreground/90">
                <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-primary-foreground/80">
          Made in India · Your data stays in India (Mumbai region)
        </p>
      </aside>

      <div className="flex flex-col">
        <header className="flex items-center justify-between px-4 py-4 sm:px-8">
          <Link to="/" className="rounded-md lg:invisible" aria-label="Teevrakarya home">
            <Logo />
          </Link>
          <ThemeToggle />
        </header>
        <main
          id="main"
          className="flex flex-1 items-start justify-center px-4 pt-4 pb-12 sm:items-center sm:px-8"
        >
          <m.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            className="w-full max-w-md"
          >
            <div className="mb-8 space-y-2">
              <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
                {title}
              </h1>
              {description ? (
                <p className="text-muted-foreground text-pretty">{description}</p>
              ) : null}
            </div>
            {children}
            {footer ? (
              <div className="mt-8 text-center text-sm text-muted-foreground">{footer}</div>
            ) : null}
          </m.div>
        </main>
      </div>
    </div>
  );
}

export function OrDivider() {
  return (
    <div className="my-6 flex items-center gap-3 text-xs tracking-wide text-muted-foreground uppercase">
      <span className="h-px flex-1 bg-border" />
      or
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
