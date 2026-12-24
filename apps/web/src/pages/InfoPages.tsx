import { PRIVACY_NOTICE_VERSION, formatDate } from '@teevrakarya/shared';
import { Compass, Globe2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, isRouteErrorResponse, useRouteError } from 'react-router';
import { Button } from '@/components/ui/button';
import { usePageTitle } from '@/hooks/use-page-title';
import { TextPage } from './PublicLayout';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-semibold">{title}</h2>
      <div className="space-y-3 text-muted-foreground [&_li]:ml-5 [&_li]:list-disc [&_strong]:text-foreground">
        {children}
      </div>
    </section>
  );
}

/** Privacy notice in plain language, following the basics of India's DPDP Act 2023. */
export function PrivacyPage() {
  usePageTitle('Privacy notice');
  return (
    <TextPage>
      <article className="space-y-10">
        <header className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">Privacy notice</h1>
          <p className="text-muted-foreground">
            Version {PRIVACY_NOTICE_VERSION} · last updated {formatDate(PRIVACY_NOTICE_VERSION)}
          </p>
        </header>
        <Section title="Who we are">
          <p>
            Teevrakarya is a client-progress tracker for software agencies, built and run by
            Ravindra Kumar (the data fiduciary under India’s Digital Personal Data Protection Act,
            2023).
          </p>
        </Section>
        <Section title="What we collect and why">
          <ul>
            <li>
              <strong>Account details</strong> (name, email, password hash or Google ID): to sign
              you in.
            </li>
            <li>
              <strong>Mobile number and country</strong>: required for agency accounts (India only
              for now), optional for invited people; used for account security.
            </li>
            <li>
              <strong>Timezone</strong>: to show dates and times correctly for you.
            </li>
            <li>
              <strong>Work content</strong> (projects, requests, comments, feedback notes,
              screenshots, links to commits): to run the service for your team and clients.
            </li>
            <li>
              <strong>Security records</strong> (sign-in times, device, IP address, change history):
              to protect accounts and keep an honest record of changes.
            </li>
          </ul>
          <p>
            We use your data only for these purposes. We do not sell it or use it for advertising.
          </p>
        </Section>
        <Section title="Where it is stored">
          <p>
            Data is stored in India (MongoDB Atlas, AWS Mumbai region). Screenshots are stored in
            that database or with Cloudinary, and are only ever shown through short-lived private
            links.
          </p>
        </Section>
        <Section title="Feedback, screenshots and AI">
          <ul>
            <li>
              Screenshots are saved again without their hidden details (such as GPS location), and
              their text is read on our own servers.
            </li>
            <li>
              If the agency turns on an AI service (the free tiers of Groq or Google Gemini, or
              Ollama on our own server), your notes and screenshot text are sent to it only to split
              them into draft requests. Free AI tiers may keep inputs under their own terms.
            </li>
            <li>
              Teevrakarya never stores invoices, payment receipts or bank details. Card numbers,
              bank account numbers, IFSC codes and PANs are removed from notes before they are saved
              or sent anywhere. Screenshots that look like invoices or bank documents are never sent
              to an AI service and are shown only to the project manager, who can delete them.
            </li>
            <li>
              The project assistant answers questions and writes daily reports from what you can see
              in the project. If an AI service is turned on, only that data and your question are
              sent to it. Your questions and answers are kept for 30 days, only you see them, and
              you can clear them at any time.
            </li>
            <li>
              Screenshots added to comments get the same check: until it finishes only you and the
              project manager see them, and anything that looks like an invoice or bank document
              stays with the project manager. Removing a comment deletes its screenshots.
            </li>
            <li>
              Release notes are written for clients from finished requests only: never internal
              tasks, code or money. If an AI service is turned on, only those lines are sent to it.
            </li>
            <li>
              Voice notes are turned into text by your browser (in Chrome, by Google’s speech
              service). We receive only the text.
            </li>
          </ul>
        </Section>
        <Section title="Who can see it">
          <p>
            Only people in your projects, and only what their role allows. For example, clients
            never see code or team-only comments, and developers never see budgets or estimates.
          </p>
        </Section>
        <Section title="Your rights">
          <ul>
            <li>
              <strong>Access</strong>: download all your data from Account → Privacy &amp; data.
            </li>
            <li>
              <strong>Correction</strong>: edit your profile at any time.
            </li>
            <li>
              <strong>Erasure and withdrawing consent</strong>: delete your account from Account →
              Privacy &amp; data. Your personal details are removed; your past work stays in
              projects as “Deleted user”.
            </li>
            <li>
              <strong>Grievances</strong>: contact the workspace owner or the Teevrakarya operator.
            </li>
          </ul>
        </Section>
        <Section title="Security and breaches">
          <p>
            Passwords are hashed with argon2id, sessions use short-lived tokens, and every change is
            recorded in an append-only log. If a personal data breach happens, we record it and
            inform affected users and the Data Protection Board of India as the law requires.
          </p>
        </Section>
        <Section title="How long we keep data">
          <p>
            We keep your data while your account is active. Sign-in sessions expire after 30 days.
            When you delete your account, your personal details are removed straight away.
          </p>
        </Section>
      </article>
    </TextPage>
  );
}

export function IndiaOnlyPage() {
  usePageTitle('Available in India');
  return (
    <TextPage>
      <div className="flex flex-col items-center gap-6 text-center">
        <div className="flex size-14 items-center justify-center rounded-full bg-accent text-accent-foreground">
          <Globe2 className="size-7" aria-hidden="true" />
        </div>
        <h1 className="text-3xl font-semibold tracking-tight text-balance">
          Teevrakarya is currently available in India only
        </h1>
        <p className="max-w-xl text-muted-foreground text-pretty">
          Right now, new agency workspaces can be created only with an Indian mobile number. We are
          starting with agencies in India so we can support them well, and we hope to open up to
          more countries later.
        </p>
        <div className="max-w-xl rounded-xl border bg-card p-6 text-left">
          <p className="font-semibold">Invited by an agency?</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Clients and team members can join from anywhere. Open the invite link from your email to
            create your account. A phone number is optional for you.
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button asChild>
            <Link to="/sign-up">Back to sign-up</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/">Home</Link>
          </Button>
        </div>
      </div>
    </TextPage>
  );
}

export function NotFoundPage() {
  usePageTitle('Page not found');
  return (
    <TextPage>
      <NotFoundContent />
    </TextPage>
  );
}

function NotFoundContent({ message }: { message?: string }) {
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <Compass className="size-12 text-muted-foreground" aria-hidden="true" />
      <h1 className="text-3xl font-semibold tracking-tight">
        {message ?? 'We couldn’t find that page'}
      </h1>
      <p className="text-muted-foreground">
        The link may be old, or you may not have access to it.
      </p>
      <Button asChild>
        <Link to="/">Go home</Link>
      </Button>
    </div>
  );
}

/** Shown if a page crashes. No technical details reach the screen. */
export function RouteErrorPage() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <TextPage>
      <NotFoundContent message={notFound ? undefined : 'Something went wrong on this page'} />
    </TextPage>
  );
}
