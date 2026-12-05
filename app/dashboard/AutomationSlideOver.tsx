'use client';

import { useState, useEffect } from 'react';
import { savePostAutomation } from './actions';
import { parseCardSettings, BUTTON_LABEL_MAX, CARD_DEFAULTS } from '@/lib/card-settings';
import { X, ChevronDown, AlertCircle } from 'lucide-react';

type Post = {
  id: string;
  caption?: string;
  media_url: string;
  thumbnail_url?: string;
  media_type: string;
  permalink: string;
};

type Automation = {
  id?: string;
  name: string;
  trigger_type: string;
  media_scope: string;
  media_id: string | null;
  keywords: string[];
  public_reply_variants: string[];
  message?: string | null;
  links?: string[] | null;
  requires_follow: boolean;
  follow_prompt_message?: string | null;
  opening_dm?: string | null;
  is_active: boolean;
};

type Props = {
  isOpen: boolean;
  onClose: () => void;
  post: Post | null;
  accountId: string;
  existingAutomation: Automation | null;
  onSuccess: () => void;
};

export default function AutomationSlideOver({
  isOpen,
  onClose,
  post,
  accountId,
  existingAutomation,
  onSuccess,
}: Props) {
  const [name, setName] = useState('');

  // 1. Keywords
  const [matchAnyComment, setMatchAnyComment] = useState(false);
  const [keywords, setKeywords] = useState('');

  // 2. Public Replies (up to 3)
  const [publicReply1, setPublicReply1] = useState('');
  const [publicReply2, setPublicReply2] = useState('');
  const [publicReply3, setPublicReply3] = useState('');

  // 3. Message & Links (up to 3)
  const [message, setMessage] = useState('');
  const [link1, setLink1] = useState('');
  const [link2, setLink2] = useState('');
  const [link3, setLink3] = useState('');

  // 4. Require follow gate
  const [requiresFollow, setRequiresFollow] = useState(false);
  const [followPromptMessage, setFollowPromptMessage] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  // 5. Button card wording (blank = default)
  const [introText, setIntroText] = useState('');
  const [getItLabel, setGetItLabel] = useState('');
  const [linkLabel1, setLinkLabel1] = useState('');
  const [linkLabel2, setLinkLabel2] = useState('');
  const [linkLabel3, setLinkLabel3] = useState('');
  const [followLabel, setFollowLabel] = useState('');
  const [followedLabel, setFollowedLabel] = useState('');

  // Status and loading states
  const [isActive, setIsActive] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Prefill form when post or existingAutomation changes
  useEffect(() => {
    if (!post) return;

    if (existingAutomation) {
      setName(existingAutomation.name);

      const hasKeywords = existingAutomation.keywords && existingAutomation.keywords.length > 0;
      setMatchAnyComment(!hasKeywords);
      setKeywords(hasKeywords ? existingAutomation.keywords.join(', ') : '');

      setPublicReply1(existingAutomation.public_reply_variants?.[0] || '');
      setPublicReply2(existingAutomation.public_reply_variants?.[1] || '');
      setPublicReply3(existingAutomation.public_reply_variants?.[2] || '');

      setMessage(existingAutomation.message || '');
      setLink1(existingAutomation.links?.[0] || '');
      setLink2(existingAutomation.links?.[1] || '');
      setLink3(existingAutomation.links?.[2] || '');

      setRequiresFollow(existingAutomation.requires_follow ?? false);
      setFollowPromptMessage(existingAutomation.follow_prompt_message || '');
      const cfg = parseCardSettings(existingAutomation.opening_dm);
      setIntroText(cfg.introText || '');
      setGetItLabel(cfg.getItLabel || '');
      setLinkLabel1(cfg.linkLabels?.[0] || '');
      setLinkLabel2(cfg.linkLabels?.[1] || '');
      setLinkLabel3(cfg.linkLabels?.[2] || '');
      setFollowLabel(cfg.followLabel || '');
      setFollowedLabel(cfg.followedLabel || '');
      setIsActive(existingAutomation.is_active);
    } else {
      const firstLine = post.caption ? post.caption.split('\n')[0] : '';
      setName(`Comment Automation: ${firstLine.substring(0, 40) || post.id}`);
      setMatchAnyComment(false);
      setKeywords('');

      setPublicReply1('Thanks! Check your DMs 📩');
      setPublicReply2('Sent you a DM! Let me know if you got it.');
      setPublicReply3('');

      setMessage('Here you go 🎉 Tap the button below 👇');
      setLink1('');
      setLink2('');
      setLink3('');

      setRequiresFollow(false);
      setFollowPromptMessage('');
      setIntroText('');
      setGetItLabel('');
      setLinkLabel1('');
      setLinkLabel2('');
      setLinkLabel3('');
      setFollowLabel('');
      setFollowedLabel('');
      setIsActive(true);
    }
    setError(null);
  }, [post, existingAutomation]);

  if (!post) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);

    const parsedKeywords = matchAnyComment
      ? []
      : keywords
          .split(',')
          .map((k) => k.trim())
          .filter((k) => k !== '');

    const parsedPublicReplies = [publicReply1, publicReply2, publicReply3]
      .map((r) => r.trim())
      .filter((r) => r !== '');

    // Keep each link paired with its button name, then drop empty links.
    const linkPairs = [
      [link1, linkLabel1],
      [link2, linkLabel2],
      [link3, linkLabel3],
    ]
      .map(([l, n]) => [l.trim(), n.trim()])
      .filter(([l]) => l !== '');
    const parsedLinks = linkPairs.map(([l]) => l);

    try {
      await savePostAutomation({
        accountId,
        name,
        triggerType: 'comment',
        mediaScope: 'specific',
        mediaId: post.id,
        keywords: parsedKeywords,
        publicReplyVariants: parsedPublicReplies,
        message,
        links: parsedLinks,
        requiresFollow,
        followPromptMessage: requiresFollow ? followPromptMessage : null,
        cardSettings: {
          introText,
          getItLabel,
          linkLabels: linkPairs.map(([, n]) => n),
          followLabel,
          followedLabel,
        },
        isActive,
      });
      onSuccess();
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message || 'Failed to save automation');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className={`fixed inset-0 z-40 bg-black/40 backdrop-blur-sm transition-opacity duration-300 ${
          isOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over Drawer */}
      <aside
        className={`fixed inset-y-0 right-0 z-50 w-full max-w-lg transform overflow-y-auto border-l border-neutral-200/90 bg-white/95 shadow-2xl backdrop-blur-xl transition-transform duration-300 ease-out dark:border-neutral-800 dark:bg-[#121214]/95 ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
        role="dialog"
        aria-modal="true"
        aria-label="Configure automation"
      >
        <div className="space-y-6 p-6 sm:p-7">
          {/* Header */}
          <div className="flex items-start justify-between gap-4 border-b border-neutral-200/80 pb-5 dark:border-neutral-800">
            <div>
              <p className="text-[11px] font-mono font-medium tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
                Automation
              </p>
              <h2 className="mt-1 text-xl font-semibold text-neutral-900 dark:text-white">
                {existingAutomation ? 'Edit automation' : 'New automation'}
              </h2>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                Define reply rules for comments on this post.
              </p>
            </div>
            <button
              onClick={onClose}
              className="rounded-full p-2 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-black dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Error Alert */}
          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50/60 p-3.5 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Post Preview Card */}
          <div className="flex items-start gap-3.5 rounded-xl border border-neutral-200/80 bg-neutral-50/70 p-3.5 dark:border-neutral-800 dark:bg-neutral-900/40">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={post.thumbnail_url || post.media_url}
              alt="Post thumbnail"
              className="h-14 w-14 rounded-lg border border-neutral-200/80 object-cover dark:border-neutral-800"
            />
            <div className="min-w-0 flex-1">
              <span className="mb-1 inline-block rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-[10px] font-medium tracking-wide text-neutral-700 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300">
                {post.media_type}
              </span>
              <p className="line-clamp-2 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                {post.caption || 'No caption'}
              </p>
            </div>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-5">
            <Field label="Automation name" id="autoName">
              <input
                id="autoName"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="apple-input"
              />
            </Field>

            {/* 1. Keywords */}
            <Section
              title="Trigger keywords"
              hint="Comma-separate to match any of these words. Leave empty to match all comments."
              right={
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={matchAnyComment}
                    onChange={(e) => setMatchAnyComment(e.target.checked)}
                    className="h-4 w-4 cursor-pointer rounded border-neutral-300 text-neutral-900 focus:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900"
                  />
                  <span className="text-xs text-neutral-600 dark:text-neutral-400">Match any</span>
                </label>
              }
            >
              <input
                type="text"
                disabled={matchAnyComment}
                placeholder="e.g. INFO, GUIDE, PROMO"
                value={keywords}
                onChange={(e) => setKeywords(e.target.value)}
                className={`apple-input ${matchAnyComment ? 'cursor-not-allowed opacity-50' : ''}`}
              />
            </Section>

            {/* 2. Public Reply Variants */}
            <Section
              title="Public reply variants"
              hint="These rotate randomly so replies feel natural."
            >
              <div className="space-y-2">
                <input
                  type="text"
                  required
                  placeholder="Variant 1 (required)"
                  value={publicReply1}
                  onChange={(e) => setPublicReply1(e.target.value)}
                  className="apple-input"
                />
                <input
                  type="text"
                  placeholder="Variant 2 (optional)"
                  value={publicReply2}
                  onChange={(e) => setPublicReply2(e.target.value)}
                  className="apple-input"
                />
                <input
                  type="text"
                  placeholder="Variant 3 (optional)"
                  value={publicReply3}
                  onChange={(e) => setPublicReply3(e.target.value)}
                  className="apple-input"
                />
              </div>
            </Section>

            {/* First DM: the "Get it" card */}
            <Section
              title="First DM · Get it button"
              hint="Sent the moment someone comments. It has no link, just this button, so it doesn't look spammy. Leave blank for the default."
            >
              <textarea
                rows={2}
                placeholder={requiresFollow ? CARD_DEFAULTS.introTextFollow('@yourpage') : CARD_DEFAULTS.introText}
                value={introText}
                onChange={(e) => setIntroText(e.target.value)}
                className="apple-input resize-none"
              />
              <LabelInput label="Button" value={getItLabel} onChange={setGetItLabel} placeholder={CARD_DEFAULTS.getItLabel} />
            </Section>

            {/* 3. Message */}
            <Section
              title="Final DM · after they tap"
              hint="Sent when they tap the button (and follow, if the follow gate is on). Your links appear as buttons under it."
            >
              <textarea
                id="messageInput"
                required
                rows={4}
                placeholder="Write your automated message…"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="apple-input resize-none"
              />
            </Section>

            {/* 4. Links (max 3), each with its button name */}
            <Section title="Link buttons" hint="Up to 3 links, each shown as a button. Name each one, e.g. “Get the guide 📘”. Tracked separately in analytics.">
              <div className="space-y-3">
                {([
                  [link1, setLink1, linkLabel1, setLinkLabel1],
                  [link2, setLink2, linkLabel2, setLinkLabel2],
                  [link3, setLink3, linkLabel3, setLinkLabel3],
                ] as const).map(([url, setUrl, lbl, setLbl], i) => (
                  <div key={i} className="space-y-1.5">
                    <input
                      type="url"
                      placeholder={`https://… (Link ${i + 1}${i ? ', optional' : ''})`}
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      className="apple-input"
                    />
                    {url.trim() && (
                      <LabelInput
                        label="Button"
                        value={lbl}
                        onChange={setLbl}
                        placeholder={CARD_DEFAULTS.linkLabel}
                      />
                    )}
                  </div>
                ))}
              </div>
            </Section>

            {/* Collapsible Advanced Section */}
            <div className="overflow-hidden rounded-2xl border border-neutral-200/80 bg-neutral-50/50 dark:border-neutral-800 dark:bg-neutral-900/40">
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="flex w-full items-center justify-between px-5 py-3.5 text-left text-[11px] font-mono font-medium tracking-wider text-neutral-600 uppercase transition-colors hover:text-black dark:text-neutral-400 dark:hover:text-white"
              >
                <span>Advanced · Follow gate</span>
                <ChevronDown
                  className={`h-4 w-4 text-neutral-400 transition-transform duration-200 ${
                    showAdvanced ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {showAdvanced && (
                <div className="space-y-4 border-t border-neutral-200/80 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-950">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={requiresFollow}
                      onChange={(e) => setRequiresFollow(e.target.checked)}
                      className="mt-1 h-4 w-4 cursor-pointer rounded border-neutral-300 text-neutral-900 focus:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900"
                    />
                    <div>
                      <span className="text-sm font-medium text-neutral-900 dark:text-white">
                        Require a follow before sending
                      </span>
                      <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                        Verifies the user follows the connected account before
                        delivering the message.
                      </p>
                    </div>
                  </label>

                  {requiresFollow && (
                    <div className="space-y-2">
                      <Field label="If they don't follow yet" id="followPrompt">
                        <textarea
                          id="followPrompt"
                          rows={2}
                          placeholder={CARD_DEFAULTS.notFollowingText('@yourpage')}
                          value={followPromptMessage}
                          onChange={(e) => setFollowPromptMessage(e.target.value)}
                          className="apple-input resize-none"
                        />
                      </Field>
                      <LabelInput label="Profile button" value={followLabel} onChange={setFollowLabel} placeholder={CARD_DEFAULTS.followLabel} />
                      <LabelInput label="Check-again button" value={followedLabel} onChange={setFollowedLabel} placeholder={CARD_DEFAULTS.followedLabel} />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Live preview of the DMs */}
            <Section title="Preview" hint="Roughly how the DMs look in Instagram.">
              <div className="space-y-3">
                <PreviewCard
                  step="1 · On comment"
                  text={introText.trim() || (requiresFollow ? CARD_DEFAULTS.introTextFollow('@yourpage') : CARD_DEFAULTS.introText)}
                  buttons={[getItLabel.trim() || CARD_DEFAULTS.getItLabel]}
                />
                {requiresFollow && (
                  <PreviewCard
                    step="2 · Not following yet"
                    text={followPromptMessage.trim() || CARD_DEFAULTS.notFollowingText('@yourpage')}
                    buttons={[followLabel.trim() || CARD_DEFAULTS.followLabel, followedLabel.trim() || CARD_DEFAULTS.followedLabel]}
                  />
                )}
                <PreviewCard
                  step={requiresFollow ? '3 · Following' : '2 · After the tap'}
                  text={message.trim() || 'Here you go 🎉'}
                  buttons={(() => {
                    const pairs = [[link1, linkLabel1], [link2, linkLabel2], [link3, linkLabel3]].filter(([l]) => l.trim());
                    return pairs.map(([, n], i) => n.trim() || (pairs.length === 1 ? CARD_DEFAULTS.linkLabel : `Open link ${i + 1} 🔗`));
                  })()}
                />
              </div>
            </Section>

            {/* Active Toggle */}
            <div className="flex items-center justify-between rounded-2xl border border-neutral-200/80 bg-neutral-50/50 p-4 dark:border-neutral-800 dark:bg-neutral-900/40">
              <div>
                <div className="text-sm font-semibold text-neutral-900 dark:text-white">Active status</div>
                <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                  When turned off, incoming comments on this post are ignored.
                </p>
              </div>
              <label className="relative inline-flex cursor-pointer items-center">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="peer sr-only"
                />
                <div className="h-6 w-11 rounded-full bg-neutral-300 transition-colors peer-checked:bg-neutral-900 dark:bg-neutral-700 dark:peer-checked:bg-white peer-focus:ring-2 peer-focus:ring-neutral-400 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white dark:after:bg-black after:transition-transform peer-checked:after:translate-x-5" />
              </label>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="submit"
                disabled={isSaving}
                className="btn-primary flex-1 py-3 text-sm disabled:opacity-50"
              >
                {isSaving
                  ? 'Saving…'
                  : existingAutomation
                    ? 'Save changes'
                    : 'Enable automation'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="btn-secondary px-5 py-3 text-sm"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      </aside>
    </>
  );
}

function Section({
  title,
  hint,
  right,
  children,
}: {
  title: string;
  hint?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2.5 rounded-2xl border border-neutral-200/80 bg-neutral-50/50 p-4 dark:border-neutral-800 dark:bg-neutral-900/40">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[11px] font-mono font-medium tracking-wider text-neutral-600 uppercase dark:text-neutral-400">
          {title}
        </h3>
        {right}
      </div>
      {children}
      {hint && <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">{hint}</p>}
    </div>
  );
}

function Field({
  label,
  id,
  children,
}: {
  label: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-[11px] font-mono font-medium tracking-wider text-neutral-600 uppercase dark:text-neutral-400"
      >
        {label}
      </label>
      {children}
    </div>
  );
}

/** A short input for a button name, with Instagram's 20-character limit. */
function LabelInput({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-28 shrink-0 text-[11px] font-mono tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
        {label}
      </span>
      <input
        type="text"
        maxLength={BUTTON_LABEL_MAX}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="apple-input flex-1"
      />
      <span className="w-10 shrink-0 text-right text-[10px] tabular-nums text-neutral-400">
        {value.length}/{BUTTON_LABEL_MAX}
      </span>
    </div>
  );
}

/** One DM bubble with its buttons, for the preview. */
function PreviewCard({ step, text, buttons }: { step: string; text: string; buttons: string[] }) {
  return (
    <div>
      <p className="mb-1 text-[10px] font-mono tracking-wider text-neutral-400 uppercase">{step}</p>
      <div className="max-w-[85%] overflow-hidden rounded-2xl border border-neutral-200 bg-white text-sm dark:border-neutral-800 dark:bg-neutral-900">
        <p className="whitespace-pre-line px-3.5 py-2.5 text-neutral-900 dark:text-neutral-100">{text}</p>
        {buttons.map((b, i) => (
          <div
            key={i}
            className="border-t border-neutral-200 px-3.5 py-2 text-center font-medium text-blue-600 dark:border-neutral-800 dark:text-blue-400"
          >
            {b}
          </div>
        ))}
      </div>
    </div>
  );
}
