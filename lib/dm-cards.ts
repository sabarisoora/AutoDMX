import { GRAPH_BASE } from '@/lib/graph';

/**
 * DM "cards": a short text with tappable buttons, like ManyChat.
 *
 * Instagram supports a few message formats. We try the nicest one first and fall back
 * if Meta rejects it, so a DM always goes out:
 *   1. button template  (text + up to 3 buttons)
 *   2. generic template (card with title/subtitle + buttons)
 *   3. plain text + quick-reply chips (links written out in the text)
 */

export type CardButton =
  | { type: 'postback'; title: string; payload: string }
  | { type: 'web_url'; title: string; url: string };

export type Recipient = { comment_id: string } | { id: string };

// Meta limits: button title 20 chars, button-template text 640 chars, generic title/subtitle 80 chars, 3 buttons.
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function cardVariants(text: string, buttons: CardButton[]): object[] {
  const btns = buttons.slice(0, 3).map((b) => ({ ...b, title: clip(b.title, 20) }));
  const body = clip(text.trim() || '👇', 640);

  const buttonTemplate = {
    attachment: { type: 'template', payload: { template_type: 'button', text: body, buttons: btns } },
  };

  const firstLine = body.split('\n').find((l) => l.trim()) || body;
  const rest = body.slice(body.indexOf(firstLine) + firstLine.length).trim();
  const genericTemplate = {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'generic',
        elements: [
          {
            title: clip(firstLine, 80),
            ...(rest ? { subtitle: clip(rest.replace(/\s*\n+\s*/g, ' '), 80) } : {}),
            buttons: btns,
          },
        ],
      },
    },
  };

  const urls = btns.filter((b) => b.type === 'web_url') as Array<{ title: string; url: string }>;
  const posts = btns.filter((b) => b.type === 'postback') as Array<{ title: string; payload: string }>;
  const plainText = {
    text: clip(body + (urls.length ? '\n\n' + urls.map((u) => `${u.title}: ${u.url}`).join('\n') : ''), 1000),
    ...(posts.length
      ? { quick_replies: posts.map((p) => ({ content_type: 'text', title: p.title, payload: p.payload })) }
      : {}),
  };

  return [buttonTemplate, genericTemplate, plainText];
}

/**
 * Sends the first variant Meta accepts. Returns which one worked, or the last error.
 */
export async function sendCard(
  igUserId: string,
  accessToken: string,
  recipient: Recipient,
  variants: object[]
): Promise<{ ok: boolean; used?: number; format?: string; error?: string }> {
  let lastError = 'no variants';
  for (let i = 0; i < variants.length; i++) {
    const res = await fetch(`${GRAPH_BASE}/${igUserId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient, message: variants[i], access_token: accessToken }),
    });
    const data = await res.json().catch(() => ({}));
    if (!data.error) return { ok: true, used: i, format: VARIANT_NAMES[i] };
    const e = data.error;
    lastError = `${e.message || 'Meta API error'} [code ${e.code}${e.error_subcode ? '/' + e.error_subcode : ''}, tried ${VARIANT_NAMES[i]}]`;
    console.warn(`[DM Card] Variant ${i} rejected: ${lastError}`);
    // A rate limit or an expired/consumed comment won't be fixed by another format.
    if (res.status === 429 || /rate limit|too many|already (been )?replied|expired|outside of allowed window/i.test(lastError)) break;
  }
  return { ok: false, error: lastError };
}

const VARIANT_NAMES = ['button card', 'generic card', 'text + chips'];

export const GET_IT = 'GET_IT';
/** Payload for the "Get it" / "I followed" buttons, tied to one automation. */
export const getItPayload = (automationId: string) => `${GET_IT}:${automationId}`;
