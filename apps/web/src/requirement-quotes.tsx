import type { z } from 'zod';
import type { basisRefSchema } from '../../../packages/contracts/src/domain';

export function RequirementQuotes({
  refs,
}: {
  refs: readonly z.infer<typeof basisRefSchema>[];
}) {
  const quotes = refs.filter((entry) => entry.quote);
  if (!quotes.length)
    return <p className="caption">此修订未保存可核对的需求原文。</p>;
  return (
    <div className="requirement-quotes">
      {quotes.map((entry, index) => (
        <figure key={index}>
          <blockquote className="preserve-lines">{entry.quote}</blockquote>
          <figcaption className="caption">
            {[
              entry.sourceName,
              entry.sourceVersionNo && 'v' + entry.sourceVersionNo,
              entry.locator,
            ]
              .filter(Boolean)
              .join(' · ')}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
