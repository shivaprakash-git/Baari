import { useState } from 'react';
import type { Lang } from '@shared/types';
import { buildContactLinks } from '../utils/url';
import { CopyIcon, MessageIcon, PhoneIcon } from './icons';

export interface ContactActionsProps {
  phone: string;
  tokenId: string;
  tokenNumber: number;
  placeName: string;
  peopleAhead: number;
  defaultLang: Lang;
  onCopied?: () => void;
}

/**
 * Zero-API operator contact actions that work immediately on real phones:
 * Call (`tel:`), SMS (`sms:` prefilled), WhatsApp (`wa.me`), and Copy message.
 */
export function ContactActions({
  phone,
  tokenId,
  tokenNumber,
  placeName,
  peopleAhead,
  defaultLang,
  onCopied,
}: ContactActionsProps) {
  const [msgLang, setMsgLang] = useState<Lang>(defaultLang);
  const links = buildContactLinks({
    phone,
    lang: msgLang,
    tokenNumber,
    placeName,
    peopleAhead,
    tokenId,
  });

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(links.message);
    } catch {
      /* fallback ignored */
    }
    onCopied?.();
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-text-muted tabular-nums">{phone}</span>
        <div
          role="group"
          aria-label="Message language"
          className="inline-flex rounded-[var(--radius-pill)] border border-border bg-surface-sunken p-0.5 text-xs"
        >
          <button
            type="button"
            aria-pressed={msgLang === 'en'}
            onClick={() => setMsgLang('en')}
            className={[
              'min-h-[36px] rounded-[var(--radius-pill)] px-2.5 font-semibold',
              msgLang === 'en' ? 'bg-accent text-accent-ink' : 'text-text-muted',
            ].join(' ')}
          >
            EN msg
          </button>
          <button
            type="button"
            aria-pressed={msgLang === 'hi'}
            onClick={() => setMsgLang('hi')}
            className={[
              'min-h-[36px] rounded-[var(--radius-pill)] px-2.5 font-semibold',
              msgLang === 'hi' ? 'bg-accent text-accent-ink' : 'text-text-muted',
            ].join(' ')}
          >
            HI msg
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <a
          href={links.telHref}
          className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm font-semibold text-text no-underline hover:bg-surface-sunken"
        >
          <PhoneIcon width={16} height={16} />
          <span>Call</span>
        </a>
        <a
          href={links.smsHref}
          className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm font-semibold text-text no-underline hover:bg-surface-sunken"
        >
          <MessageIcon width={16} height={16} />
          <span>SMS</span>
        </a>
        <a
          href={links.whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-[#16A34A] bg-[#DCFCE7] px-3 text-sm font-semibold text-[#166534] no-underline hover:brightness-95"
        >
          <MessageIcon width={16} height={16} />
          <span>WhatsApp</span>
        </a>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm font-semibold text-text hover:bg-surface-sunken"
        >
          <CopyIcon width={16} height={16} />
          <span>Copy</span>
        </button>
      </div>
    </div>
  );
}
