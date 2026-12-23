import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router';

const BOLD = /(\*[^*\n]+\*)/g;
/** Request keys such as TK-12. The capture group keeps them in split() results. */
const KEY = /\b([A-Z][A-Z0-9]{0,9}-\d{1,7})\b/g;

/** Request keys listed in `links` become links; everything else stays text. */
function withLinks(text: string, links: ReadonlyMap<string, string>, prefix: string): ReactNode[] {
  return text.split(KEY).map((part, index) => {
    const href = index % 2 === 1 ? links.get(part) : undefined;
    return href ? (
      <Link
        key={`${prefix}-${index}`}
        to={href}
        className="font-mono text-[0.95em] text-primary underline-offset-2 hover:underline"
      >
        {part}
      </Link>
    ) : (
      <Fragment key={`${prefix}-${index}`}>{part}</Fragment>
    );
  });
}

const NO_LINKS: ReadonlyMap<string, string> = new Map();

/**
 * Shows WhatsApp-style *bold* as bold, line breaks as written, and known request keys as links.
 * Everything else stays plain text (React escapes it), so model output can never inject markup.
 */
export function RichText({
  text,
  links = NO_LINKS,
}: {
  text: string;
  links?: ReadonlyMap<string, string>;
}) {
  return (
    <p className="text-sm leading-relaxed wrap-break-word whitespace-pre-wrap">
      {text
        .split(BOLD)
        .map((part, index) =>
          /^\*[^*\n]+\*$/.test(part) ? (
            <strong key={index}>{withLinks(part.slice(1, -1), links, String(index))}</strong>
          ) : (
            <Fragment key={index}>{withLinks(part, links, String(index))}</Fragment>
          ),
        )}
    </p>
  );
}
