import { m } from 'framer-motion';
import {
  ArrowRight,
  Boxes,
  Bot,
  EyeOff,
  GitCommitHorizontal,
  LockKeyhole,
  MapPin,
  MessageSquareText,
  ShieldCheck,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { usePageTitle } from '@/hooks/use-page-title';
import { PublicFooter, PublicHeader } from './PublicLayout';

const FEATURES = [
  {
    icon: Sparkles,
    title: 'Feedback becomes requests',
    text: 'Paste notes, drop screenshots or record a voice note. AI splits them into clear requests your client confirms.',
  },
  {
    icon: GitCommitHorizontal,
    title: 'Commits prove progress',
    text: 'Mention TK-12 in a commit and it links itself. A merged pull request moves the card toward Done.',
  },
  {
    icon: UsersRound,
    title: 'A portal clients love',
    text: '“19 Dec demo: 8 of 11 done.” Clients accept or reopen work with a comment, without chasing you on WhatsApp.',
  },
  {
    icon: ShieldCheck,
    title: 'Roles done right',
    text: 'Five project roles, enforced on the server. Developers never see budgets. Clients never see code.',
  },
  {
    icon: Boxes,
    title: '3D feature map',
    text: 'See requests, commits and files as a connected map, coloured by repository.',
  },
  {
    icon: Bot,
    title: 'Works with AI assistants',
    text: 'An MCP server lets Claude, VS Code or Cursor read and update the project with your permissions only.',
  },
];

const STEPS = [
  { title: 'Client sends feedback', text: 'Notes, screenshots or voice, grouped by meeting.' },
  { title: 'AI drafts requests', text: 'The client confirms each one before work starts.' },
  { title: 'Your team builds', text: 'Every commit and pull request links back to its request.' },
  { title: 'Client accepts', text: 'Or reopens it with a comment. Progress is always live.' },
];

const TRUST = [
  { icon: MapPin, title: 'Data stays in India', text: 'Stored in the AWS Mumbai region.' },
  {
    icon: LockKeyhole,
    title: 'DPDP Act basics',
    text: 'Clear consent, data download and account deletion.',
  },
  {
    icon: EyeOff,
    title: 'Need-to-know by default',
    text: 'Each role gets only what it needs, checked on every request.',
  },
];

function Reveal({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  return (
    <m.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.4, delay, ease: 'easeOut' }}
    >
      {children}
    </m.div>
  );
}

/** A small, static preview of the client portal for the hero. */
function PortalPreview() {
  const rows = [
    {
      key: 'TK-12',
      title: 'Fix checkout total rounding',
      status: 'Done',
      tone: 'bg-success-soft text-success',
      commit: 'a1f3c9e',
    },
    {
      key: 'TK-13',
      title: 'Add Hindi labels to signup',
      status: 'In review',
      tone: 'bg-info-soft text-foreground',
      commit: '7be20d4',
    },
    {
      key: 'TK-14',
      title: 'Export orders as CSV',
      status: 'In progress',
      tone: 'bg-warning-soft text-warning',
      commit: '—',
    },
  ];
  return (
    <div
      className="rounded-2xl border bg-card p-4 shadow-xl shadow-primary/5 sm:p-6"
      aria-label="Example of a client progress view"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm text-muted-foreground">Acme Web · client portal</p>
          <p className="font-semibold">19 Dec demo: 8 of 11 done</p>
        </div>
        <Badge className="bg-success-soft text-success">On track</Badge>
      </div>
      <div className="mt-4 h-2 rounded-full bg-muted" role="presentation">
        <div className="h-2 rounded-full bg-primary" style={{ width: `${(8 / 11) * 100}%` }} />
      </div>
      <ul className="mt-5 divide-y">
        {rows.map((row) => (
          <li key={row.key} className="flex items-center gap-3 py-3">
            <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">{row.key}</span>
            <span className="min-w-0 flex-1 truncate text-sm">{row.title}</span>
            <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
              {row.commit}
            </span>
            <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-medium ${row.tone}`}>
              {row.status}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LandingPage() {
  usePageTitle();
  return (
    <div className="flex min-h-dvh flex-col">
      <PublicHeader>
        <Button asChild variant="ghost" size="sm" className="hidden md:inline-flex">
          <a href="#features">Features</a>
        </Button>
        <Button asChild variant="ghost" size="sm" className="hidden md:inline-flex">
          <a href="#how-it-works">How it works</a>
        </Button>
      </PublicHeader>

      <main id="main" className="flex-1">
        <section className="relative overflow-hidden">
          <div
            className="pointer-events-none absolute inset-x-0 -top-40 -z-10 mx-auto h-96 max-w-4xl rounded-full bg-primary/10 blur-3xl"
            aria-hidden="true"
          />
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 md:py-24 lg:grid-cols-2">
            <Reveal>
              <div className="space-y-6">
                <Badge variant="outline" className="gap-1.5 py-1">
                  <MessageSquareText className="size-3.5" aria-hidden="true" /> For software
                  agencies in India
                </Badge>
                <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl">
                  Client feedback in. <span className="text-primary">Proof of progress out.</span>
                </h1>
                <p className="max-w-xl text-lg text-muted-foreground text-pretty">
                  Teevrakarya turns messy client notes into tracked requests, links every commit to
                  the request it delivers, and shows clients live progress. No more “is point 6 done
                  yet?”
                </p>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <Button asChild size="lg">
                    <Link to="/sign-up">
                      Create your workspace <ArrowRight />
                    </Link>
                  </Button>
                  <Button asChild size="lg" variant="outline">
                    <Link to="/sign-in">Sign in</Link>
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  Free to use. Clients and team members can join from any country.
                </p>
              </div>
            </Reveal>
            <Reveal delay={0.1}>
              <PortalPreview />
            </Reveal>
          </div>
        </section>

        <section id="features" className="scroll-mt-20 border-t bg-muted/40">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-24">
            <Reveal>
              <h2 className="text-3xl font-semibold tracking-tight">
                Everything between “demo done” and “client happy”
              </h2>
            </Reveal>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feature, index) => (
                <Reveal key={feature.title} delay={index * 0.05}>
                  <article className="h-full rounded-xl border bg-card p-6 transition-shadow hover:shadow-md">
                    <feature.icon className="size-6 text-primary" aria-hidden="true" />
                    <h3 className="mt-4 font-semibold">{feature.title}</h3>
                    <p className="mt-2 text-sm text-muted-foreground">{feature.text}</p>
                  </article>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <section id="how-it-works" className="scroll-mt-20 border-t">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-24">
            <h2 className="text-3xl font-semibold tracking-tight">How it works</h2>
            <ol className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((step, index) => (
                <li key={step.title} className="relative rounded-xl border p-6">
                  <span className="flex size-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
                    {index + 1}
                  </span>
                  <h3 className="mt-4 font-semibold">{step.title}</h3>
                  <p className="mt-2 text-sm text-muted-foreground">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="border-t bg-muted/40">
          <div className="mx-auto grid max-w-6xl gap-6 px-4 py-16 sm:px-6 md:grid-cols-3">
            {TRUST.map((item) => (
              <div key={item.title} className="flex gap-4">
                <item.icon className="mt-1 size-6 shrink-0 text-primary" aria-hidden="true" />
                <div>
                  <h3 className="font-semibold">{item.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{item.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="border-t">
          <div className="mx-auto flex max-w-6xl flex-col items-center gap-6 px-4 py-16 text-center sm:px-6 md:py-24">
            <h2 className="max-w-2xl text-3xl font-semibold tracking-tight text-balance">
              Your next client demo can end with a link, not a to-do list.
            </h2>
            <Button asChild size="lg">
              <Link to="/sign-up">
                Get started <ArrowRight />
              </Link>
            </Button>
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
