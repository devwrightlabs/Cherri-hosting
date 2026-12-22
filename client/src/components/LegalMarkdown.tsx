import { Fragment, type ReactNode } from 'react';

const MARKER_RE =
  /(\[(?:BRENDEN TO CONFIRM|ATTORNEY REVIEW REQUIRED)(?::[^\]]*)?\])/g;
const INLINE_RE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const markerParts = text.split(MARKER_RE);

  markerParts.forEach((part, markerIndex) => {
    if (!part) return;
    MARKER_RE.lastIndex = 0;
    if (MARKER_RE.test(part)) {
      MARKER_RE.lastIndex = 0;
      nodes.push(
        <mark
          key={`${keyPrefix}-m-${markerIndex}`}
          data-legal-marker="true"
          className="legal-marker mx-0.5 inline break-words rounded-md bg-cherry-400/20 px-1.5 py-0.5 font-mono text-[12px] font-semibold leading-snug text-cherry-200"
        >
          {part}
        </mark>,
      );
      return;
    }
    MARKER_RE.lastIndex = 0;

    const inlineParts = part.split(INLINE_RE);
    inlineParts.forEach((inline, inlineIndex) => {
      if (!inline) return;
      const key = `${keyPrefix}-i-${markerIndex}-${inlineIndex}`;
      if (inline.startsWith('**') && inline.endsWith('**')) {
        nodes.push(
          <strong key={key} className="font-semibold text-ink">
            {inline.slice(2, -2)}
          </strong>,
        );
        return;
      }
      if (inline.startsWith('`') && inline.endsWith('`')) {
        nodes.push(
          <code key={key} className="break-all rounded bg-surface-800 px-1 py-0.5 font-mono text-[12px] text-ink">
            {inline.slice(1, -1)}
          </code>,
        );
        return;
      }
      const linkMatch = inline.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        nodes.push(
          <a
            key={key}
            href={linkMatch[2]}
            className="break-all text-cherry-400 underline"
            target="_blank"
            rel="noreferrer"
          >
            {linkMatch[1]}
          </a>,
        );
        return;
      }
      nodes.push(<Fragment key={key}>{inline}</Fragment>);
    });
  });

  return nodes;
}

function isTableSeparator(line: string): boolean {
  return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line.trim());
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

export default function LegalMarkdown({ source }: { source: string }) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let index = 0;
  let blockKey = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quote: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) {
        quote.push(lines[index].trim().replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push(
        <blockquote
          key={`b-${blockKey++}`}
          className="min-w-0 break-words rounded-xl border border-cherry-400/30 bg-surface-900 px-3 py-3 text-[13px] leading-relaxed text-ink-mut"
        >
          {quote.map((quoteLine, quoteIndex) => (
            <p key={`q-${quoteIndex}`} className={quoteIndex === 0 ? '' : 'mt-2'}>
              {renderInline(quoteLine, `q-${blockKey}-${quoteIndex}`)}
            </p>
          ))}
        </blockquote>,
      );
      continue;
    }

    if (trimmed.startsWith('# ')) {
      blocks.push(
        <h1 key={`b-${blockKey++}`} className="break-words font-display text-3xl font-bold text-ink">
          {renderInline(trimmed.slice(2), `h1-${blockKey}`)}
        </h1>,
      );
      index += 1;
      continue;
    }

    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h2 key={`b-${blockKey++}`} className="break-words pt-2 font-display text-xl font-bold text-ink">
          {renderInline(trimmed.slice(3), `h2-${blockKey}`)}
        </h2>,
      );
      index += 1;
      continue;
    }

    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h3 key={`b-${blockKey++}`} className="break-words font-display text-base font-semibold text-ink">
          {renderInline(trimmed.slice(4), `h3-${blockKey}`)}
        </h3>,
      );
      index += 1;
      continue;
    }

    if (trimmed.startsWith('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const headers = splitTableRow(trimmed);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].trim().startsWith('|')) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      blocks.push(
        <div key={`b-${blockKey++}`} className="min-w-0 max-w-full space-y-3">
          {rows.map((row, rowIndex) => (
            <article
              key={`row-${rowIndex}`}
              className="min-w-0 break-words rounded-xl border border-hairline bg-surface-900 px-3 py-3"
            >
              {headers.map((header, cellIndex) => (
                <p key={`cell-${cellIndex}`} className={cellIndex === 0 ? '' : 'mt-2'}>
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-cherry-400">
                    {header}
                  </span>
                  <span className="mt-1 block text-sm leading-relaxed text-ink-mut">
                    {renderInline(row[cellIndex] ?? '', `t-${blockKey}-${rowIndex}-${cellIndex}`)}
                  </span>
                </p>
              ))}
            </article>
          ))}
        </div>,
      );
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (index < lines.length && /^[-*]\s+/.test(lines[index].trim())) {
        items.push(lines[index].trim().replace(/^[-*]\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ul key={`b-${blockKey++}`} className="min-w-0 list-disc space-y-2 break-words pl-5">
          {items.map((item, itemIndex) => (
            <li key={`li-${itemIndex}`}>{renderInline(item, `ul-${blockKey}-${itemIndex}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (index < lines.length && /^\d+\.\s+/.test(lines[index].trim())) {
        items.push(lines[index].trim().replace(/^\d+\.\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ol key={`b-${blockKey++}`} className="min-w-0 list-decimal space-y-2 break-words pl-5">
          {items.map((item, itemIndex) => (
            <li key={`li-${itemIndex}`}>{renderInline(item, `ol-${blockKey}-${itemIndex}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const paragraph: string[] = [trimmed];
    index += 1;
    while (
      index < lines.length &&
      lines[index].trim() &&
      !lines[index].trim().startsWith('#') &&
      !lines[index].trim().startsWith('>') &&
      !lines[index].trim().startsWith('|') &&
      !/^[-*]\s+/.test(lines[index].trim()) &&
      !/^\d+\.\s+/.test(lines[index].trim())
    ) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push(
      <p key={`b-${blockKey++}`} className="min-w-0 break-words">
        {renderInline(paragraph.join(' '), `p-${blockKey}`)}
      </p>,
    );
  }

  return <div className="legal-markdown min-w-0 max-w-full space-y-4 overflow-x-hidden break-words">{blocks}</div>;
}
