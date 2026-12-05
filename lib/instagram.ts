import { decrypt } from '@/lib/crypto';
import { supabase } from '@/lib/supabase';
import { HOURLY_DM_LIMIT, GRAPH_BASE, saveConnectedAccount } from '@/lib/graph';
import { cardVariants, sendCard, getItPayload, GET_IT, type CardButton } from '@/lib/dm-cards';
import { parseCardSettings, CARD_DEFAULTS } from '@/lib/card-settings';

interface InstagramComment {
  id: string;
  text?: string;
  created_time?: number;
  media?: {
    id: string;
  };
  from?: {
    id: string;
    username: string;
  };
}

interface InstagramAutomation {
  id: string;
  account_id: string;
  name: string;
  public_reply_variants?: string[];
  message?: string | null;
  links?: string[] | null;
  requires_follow?: boolean;
  follow_prompt_message?: string | null;
  opening_dm?: string | null; // JSON CardSettings (button wording)
  is_active?: boolean;
}

interface ConversationStateWithAutomation {
  id: string;
  contact_id: string;
  automation_id: string;
  current_step: string;
  window_expires_at: string;
  automations: InstagramAutomation | null;
}

/**
 * Executes a Meta Graph API call with exponential backoff on HTTP 429 (Rate Limit) errors.
 */
async function fetchWithBackoff(
  url: string,
  options: RequestInit,
  retries = 3,
  delay = 1000
): Promise<Response> {
  try {
    const res = await fetch(url, options);
    if (res.status === 429 && retries > 0) {
      console.warn(`[Meta API] Rate limited (429). Retrying in ${delay}ms... (${retries} retries left)`);
      await new Promise((resolve) => setTimeout(resolve, delay));
      return fetchWithBackoff(url, options, retries - 1, delay * 2);
    }
    return res;
  } catch (err) {
    if (retries > 0) {
      console.warn(`[Meta API] Fetch failed. Retrying in ${delay}ms... (${retries} retries left)`);
      await new Promise((resolve) => setTimeout(resolve, delay));
      return fetchWithBackoff(url, options, retries - 1, delay * 2);
    }
    throw err;
  }
}

/**
 * Core Instagram comment webhook trigger logic.
 */
interface DecryptedAccount {
  id: string;
  ig_user_id: string;
  encrypted_access_token: string;
  ig_username?: string;
}

/**
 * Builds the final card: the automation's message plus one "Open link" button per
 * (click-tracked) link. Instagram allows 3 buttons; any extra links go into the text.
 */
async function buildFinalCard(automation: InstagramAutomation): Promise<{ text: string; buttons: CardButton[] }> {
  const cfg = parseCardSettings(automation.opening_dm);
  const links = await trackedLinks(automation);
  const text = (automation.message || '').trim() || 'Here you go 🎉';
  const buttons: CardButton[] = links.slice(0, 3).map((url, i) => ({
    type: 'web_url',
    title:
      cfg.linkLabels?.[i]?.trim() ||
      (links.length === 1 ? CARD_DEFAULTS.linkLabel : `${CARD_DEFAULTS.linkLabel.replace(' 🔗', '')} ${i + 1} 🔗`),
    url,
  }));
  const extra = links.slice(3);
  return { text: extra.length ? `${text}\n\n${extra.join('\n')}` : text, buttons };
}

/** The intro card sent as the comment reply: no link yet, just a "Get it" button. */
function buildIntroCard(automation: InstagramAutomation, igUsername?: string): { text: string; buttons: CardButton[] } {
  const cfg = parseCardSettings(automation.opening_dm);
  const handle = igUsername ? `@${igUsername}` : 'us';
  const text =
    cfg.introText?.trim() ||
    (automation.requires_follow ? CARD_DEFAULTS.introTextFollow(handle) : CARD_DEFAULTS.introText);
  return {
    text,
    buttons: [{ type: 'postback', title: cfg.getItLabel?.trim() || CARD_DEFAULTS.getItLabel, payload: getItPayload(automation.id) }],
  };
}

/** The "not following yet" card: a button to open the profile and one to try again. */
function buildFollowCard(automation: InstagramAutomation, igUsername?: string): { text: string; buttons: CardButton[] } {
  const cfg = parseCardSettings(automation.opening_dm);
  const handle = igUsername ? `@${igUsername}` : 'our page';
  const buttons: CardButton[] = [];
  if (igUsername) {
    buttons.push({ type: 'web_url', title: cfg.followLabel?.trim() || CARD_DEFAULTS.followLabel, url: `https://www.instagram.com/${igUsername}` });
  }
  buttons.push({ type: 'postback', title: cfg.followedLabel?.trim() || CARD_DEFAULTS.followedLabel, payload: getItPayload(automation.id) });
  const text = (automation.follow_prompt_message || '').trim() || CARD_DEFAULTS.notFollowingText(handle);
  return { text, buttons };
}

/** Click-tracked versions of the automation's links. */
async function trackedLinks(automation: InstagramAutomation): Promise<string[]> {
  const links = automation.links || [];
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  const trackingLinks: string[] = [];
  {
    for (const link of links) {
      const { data: trackData, error: trackError } = await supabase
        .from('tracked_links')
        .insert({
          automation_id: automation.id,
          original_url: link,
        })
        .select('id')
        .single();

      if (trackError || !trackData) {
        console.error('[Redirect Link] Failed to create tracked link:', trackError);
        trackingLinks.push(link);
      } else {
        trackingLinks.push(`${siteUrl}/r/${trackData.id}`);
      }
    }
  }
  return trackingLinks;
}

/**
 * Verifies follow status of the user using the Instagram profile API.
 */
async function checkFollowStatus(
  senderId: string,
  accessToken: string,
  contactId: string,
  automationId: string
): Promise<'yes' | 'no' | 'unknown'> {
  try {
    console.log(`[Meta API] Checking follow status for IGSID: ${senderId}`);
    const profileRes = await fetchWithBackoff(
      `${GRAPH_BASE}/${senderId}?fields=is_user_follow_business&access_token=${accessToken}`,
      { method: 'GET' }
    );
    const profileData = await profileRes.json();
    
    if (profileData.error) {
      console.error(`[Meta API Error] Follow status check returned error:`, profileData.error.message);
      await supabase.from('message_log').insert({
        contact_id: contactId,
        automation_id: automationId,
        direction: 'out',
        content: `Follow status unknown: ${profileData.error.message}`,
        status: 'follow_unknown',
      });
      // #230 = the person has not interacted with our DMs yet, so Instagram hides follow status.
      return 'unknown';
    }

    const followsBusiness = profileData.is_user_follow_business ?? profileData.follows_business;
    if (followsBusiness === undefined) {
      console.warn(
        `[Meta API Warning] 'follows_business' field is missing or unavailable. Meta may have deprecated it or client permissions are insufficient. Defaulting to 'true' (fail open).`
      );
      await supabase.from('message_log').insert({
        contact_id: contactId,
        automation_id: automationId,
        direction: 'out',
        content: 'Follow status unknown (field missing)',
        status: 'follow_unknown',
      });
      return 'unknown';
    }

    const isFollowing = !!followsBusiness;
    await supabase.from('message_log').insert({
      contact_id: contactId,
      automation_id: automationId,
      direction: 'out',
      content: isFollowing ? 'Follow check passed' : 'Follow check failed',
      status: isFollowing ? 'follow_passed' : 'follow_failed',
    });
    return isFollowing ? 'yes' : 'no';
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[Meta API Error] Failed to fetch user profile:`, err);
    await supabase.from('message_log').insert({
      contact_id: contactId,
      automation_id: automationId,
      direction: 'out',
      content: `Follow status unknown (exception: ${errorMsg})`,
      status: 'follow_unknown',
    });
    return 'unknown';
  }
}

/** Logs one outgoing card in message_log. */
async function logOut(
  contactId: string,
  automationId: string,
  card: { text: string; buttons: CardButton[] },
  status: string,
  format?: string
) {
  const btns = card.buttons.map((b) => `[${b.title}]`).join(' ');
  await supabase.from('message_log').insert({
    contact_id: contactId,
    automation_id: automationId,
    direction: 'out',
    content: (btns ? `${card.text}\n${btns}` : card.text) + (format ? `\n· sent as ${format}` : ''),
    status,
  });
}

/**
 * Sends the comment's private reply (a card) immediately, or queues it if the hourly limit is hit.
 */
async function sendOrQueueReply(
  account: DecryptedAccount,
  accessToken: string,
  contactId: string,
  comment: InstagramComment,
  automation: InstagramAutomation,
  card: { text: string; buttons: CardButton[] }
) {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from('message_log')
    .select('id, contacts!inner(account_id)', { count: 'exact', head: true })
    .eq('direction', 'out')
    .eq('status', 'sent')
    .eq('contacts.account_id', account.id)
    .gt('created_at', oneHourAgo);

  const variants = cardVariants(card.text, card.buttons);

  if ((count || 0) < HOURLY_DM_LIMIT) {
    console.log(`[Meta API] Sending private reply card for comment ${comment.id}`);
    const result = await sendCard(account.ig_user_id, accessToken, { comment_id: comment.id }, variants);
    if (result.ok) {
      console.log(`[Meta API] Private reply sent (variant ${result.used}) for comment ${comment.id}`);
      await logOut(contactId, automation.id, card, 'sent', result.format);
    } else {
      console.error(`[Meta API Error] Failed to send private reply:`, result.error);
      await logOut(contactId, automation.id, card, `failed: ${result.error}`);
    }
  } else {
    console.log(`[Send Queue] Rate limit of ${HOURLY_DM_LIMIT} reached. Queueing card for comment ${comment.id}`);
    await supabase.from('send_queue').insert({
      account_id: account.id,
      contact_id: contactId,
      payload: {
        comment_id: comment.id,
        message: card.text,
        variants,
        automation_id: automation.id,
        comment_created_time: comment.created_time,
      },
      scheduled_for: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      sent: false,
      attempts: 0,
    });
  }
}

/**
 * Core Instagram comment webhook trigger logic.
 */
export async function handleCommentTrigger(
  comment: InstagramComment,
  automation: InstagramAutomation
) {
  try {
    console.log(`[Instagram Trigger] Processing comment trigger ${comment.id}`);

    // 1. Fetch and decrypt the account's access token
    const { data: accountData, error: accountError } = await supabase
      .from('accounts')
      .select('id, encrypted_access_token, ig_user_id, ig_username')
      .eq('id', automation.account_id)
      .single();

    if (accountError || !accountData) {
      throw new Error(`Account not found or access denied: ${automation.account_id}`);
    }

    const account: DecryptedAccount = accountData;
    const accessToken = decrypt(account.encrypted_access_token);

    // 1b. Verify comment is within 7 days (limit set by Meta)
    if (comment.created_time) {
      const sevenDaysInSeconds = 7 * 24 * 60 * 60;
      const nowInSeconds = Math.floor(Date.now() / 1000);
      if (nowInSeconds - comment.created_time > sevenDaysInSeconds) {
        console.warn(`[Instagram Trigger] Comment ${comment.id} is older than 7 days. Skipping private reply.`);
        return;
      }
    }

    // 2. Post a random public reply variant immediately (Unconditional & first action)
    const replies = automation.public_reply_variants || [];
    if (replies.length > 0) {
      const randomReply = replies[Math.floor(Math.random() * replies.length)];
      console.log(`[Meta API] Posting public reply variant: "${randomReply}" to comment ${comment.id}`);
      
      const replyRes = await fetchWithBackoff(
        `${GRAPH_BASE}/${comment.id}/replies`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: randomReply,
            access_token: accessToken,
          }),
        }
      );
      
      const replyData = await replyRes.json();
      if (replyData.error) {
        console.error(`[Meta API Error] Failed to post public reply:`, replyData.error.message);
      } else {
        console.log(`[Meta API] Public reply posted successfully for comment ${comment.id}`);
      }
    }

    // 3. Upsert contact record for the commenter
    if (!comment.from || !comment.from.id) {
      throw new Error('Comment payload missing sender details (from.id).');
    }

    let contactId = '';
    const { data: existingContact } = await supabase
      .from('contacts')
      .select('id, email')
      .eq('account_id', account.id)
      .eq('igsid', comment.from.id)
      .maybeSingle();

    if (existingContact) {
      contactId = existingContact.id;
      await supabase
        .from('contacts')
        .update({
          last_interaction_at: new Date().toISOString(),
          username: comment.from.username,
        })
        .eq('id', contactId);
    } else {
      const { data: newContact, error: insertError } = await supabase
        .from('contacts')
        .insert({
          account_id: account.id,
          igsid: comment.from.id,
          username: comment.from.username,
          last_interaction_at: new Date().toISOString(),
        })
        .select('id')
        .single();

      if (insertError || !newContact) {
        throw new Error(`Failed to create contact record in DB: ${insertError?.message}`);
      }
      contactId = newContact.id;
    }

    // Log the incoming comment
    await supabase.from('message_log').insert({
      contact_id: contactId,
      automation_id: automation.id,
      direction: 'in',
      content: comment.text || '',
      status: 'comment_received',
    });

    // 4. Reply with a "Get it" card. No link and no follow check yet: Instagram only
    //    reveals follow status after the person interacts with our DMs, and a button
    //    tap counts. The tap arrives as a postback (handleMessageEvent).
    const nextStep = 'awaiting_get_it';
    await sendOrQueueReply(account, accessToken, contactId, comment, automation, buildIntroCard(automation, account.ig_username));

    // 6. Upsert conversation state
    const { data: existingState } = await supabase
      .from('conversation_state')
      .select('id')
      .eq('contact_id', contactId)
      .eq('automation_id', automation.id)
      .maybeSingle();

    const stateData = {
      contact_id: contactId,
      automation_id: automation.id,
      current_step: nextStep,
      window_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    };

    if (existingState) {
      await supabase
        .from('conversation_state')
        .update(stateData)
        .eq('id', existingState.id);
    } else {
      await supabase
        .from('conversation_state')
        .insert(stateData);
    }
    
    console.log(`[Instagram Trigger] Successfully completed trigger sequence for comment ${comment.id}`);
  } catch (err) {
    console.error(`[Instagram Trigger Error] Failed to process comment trigger for comment ${comment.id}:`, err);
  }
}

/**
 * Processes incoming message events when a contact replies in DM.
 */
export async function handleMessageEvent(
  senderId: string,     // The contact's IGSID
  recipientId: string,  // The business profile's Instagram User ID
  text: string,         // Message text content (or the button title for a tap)
  postbackPayload?: string, // Set when the person tapped one of our buttons
  eventKind?: string        // 'button tap' | 'quick reply' | 'typed' (for the log)
) {
  console.log(`[DM Handler] Received message from ${senderId}, looking up contact...`);
  try {
    console.log(`[Instagram Webhook DM] Received message from ${senderId} to ${recipientId}: "${text}"`);

    // 1. Resolve connected account (single-tenant routing)
    const { data: accountData, error: accountError } = await supabase
      .from('accounts')
      .select('id, encrypted_access_token, ig_user_id, ig_username')
      .limit(1)
      .maybeSingle();

    if (accountError || !accountData) {
      console.warn(`[Instagram Webhook DM] Account not found in database: ${accountError?.message || 'Empty accounts table'}`);
      return;
    }

    const account: DecryptedAccount = accountData;

    // 2. Find contact
    const { data: contact, error: contactError } = await supabase
      .from('contacts')
      .select('*')
      .eq('account_id', account.id)
      .eq('igsid', senderId)
      .maybeSingle();

    if (contactError || !contact) {
      console.log(`[Instagram Webhook DM] No contact record found for sender: ${senderId}`);
      return;
    }

    // Update last interaction time
    await supabase
      .from('contacts')
      .update({ last_interaction_at: new Date().toISOString() })
      .eq('id', contact.id);

    // 3. Fetch ALL active conversation states for this contact.
    //    A user may have commented on multiple reels, each with its own automation.
    //    We must process every pending state, not just the most recent one.
    const { data: allStatesData, error: stateError } = await supabase
      .from('conversation_state')
      .select('*, automations(*)')
      .eq('contact_id', contact.id)
      .gt('window_expires_at', new Date().toISOString())
      .order('created_at', { ascending: false });

    if (stateError || !allStatesData || allStatesData.length === 0) {
      console.log(`[Instagram Webhook DM] No active conversation states for contact: ${contact.id}`);
      return;
    }

    const allStates = allStatesData as unknown as ConversationStateWithAutomation[];
    const accessToken = decrypt(account.encrypted_access_token);

    // Log the incoming DM once, attributed to the most recent automation
    const primaryAutomation = allStates[0].automations;
    if (primaryAutomation) {
      await supabase.from('message_log').insert({
        contact_id: contact.id,
        automation_id: primaryAutomation.id,
        direction: 'in',
        content: eventKind ? `${text} · ${eventKind}` : text,
        status: 'dm_received',
      });
    }

    // Sends a card as a normal DM and logs it.
    const sendDmCard = async (card: { text: string; buttons: CardButton[] }, automationId: string) => {
      const result = await sendCard(account.ig_user_id, accessToken, { id: senderId }, cardVariants(card.text, card.buttons));
      if (!result.ok) console.error(`[Meta API Error] Failed to send DM card:`, result.error);
      await logOut(contact.id, automationId, card, result.ok ? 'sent' : `failed: ${result.error}`, result.format);
      return result.ok;
    };

    // 4. States still waiting for a "Get it" / "I followed" tap
    let pending = allStates.filter(
      (s) => (s.current_step === 'awaiting_get_it' || s.current_step === 'awaiting_follow_recheck') && s.automations
    );
    if (pending.length === 0) {
      console.log(`[Instagram Webhook DM] Nothing pending for contact: ${contact.id}`);
      return;
    }

    // 5. Was this a tap on one of our buttons? (old quick-reply text still accepted)
    const lower = text.trim().toLowerCase();
    const payload = postbackPayload || '';
    const isGetIt = payload.startsWith(`${GET_IT}:`) || payload === GET_IT;
    const isLegacyFollowed = payload === 'I_FOLLOWED' || text.trim() === 'I_FOLLOWED' || lower.startsWith('i followed');
    // Any typed reply also counts: a typed message always opens Instagram's 24h window,
    // so it works even where a tap isn't accepted as "replying".
    const isTypedReply = !payload && text.trim().length > 0;
    if (!isGetIt && !isLegacyFollowed && !isTypedReply) {
      console.log(`[Instagram Webhook DM] Not a button tap or reply, ignoring.`);
      return;
    }
    // A tap names its automation: answer just that one if it is still pending.
    if (payload.startsWith(`${GET_IT}:`)) {
      const id = payload.slice(GET_IT.length + 1);
      const match = pending.filter((s) => s.automations!.id === id);
      if (match.length) pending = match;
    }

    // 6. Follow gate: the tap counts as interaction, so follow status is now readable.
    const gated = pending.filter((s) => s.automations!.requires_follow);
    let following: 'yes' | 'no' | 'unknown' = 'yes';
    if (gated.length) {
      following = await checkFollowStatus(senderId, accessToken, contact.id, gated[0].automations!.id);
    }

    for (const state of pending) {
      const automation = state.automations!;
      if (automation.requires_follow && following === 'no') continue;
      const delivered = await sendDmCard(await buildFinalCard(automation), automation.id);
      if (!delivered) {
        // Instagram refused (usually: a tap inside a message request doesn't open the chat).
        // Keep it pending so a typed reply ("YES") still delivers the link.
        console.warn(`[Instagram Webhook DM] Link not delivered for automation ${automation.id}; still pending.`);
        continue;
      }
      await supabase.from('conversation_state').update({ current_step: 'completed' }).eq('id', state.id);
      console.log(`[Instagram Webhook DM] Delivered link for automation ${automation.id}.`);
    }

    if (following === 'no' && gated.length) {
      // One "not following yet" card, for the most recent gated automation.
      const automation = gated[0].automations!;
      await sendDmCard(buildFollowCard(automation, account.ig_username), automation.id);
      await supabase
        .from('conversation_state')
        .update({ current_step: 'awaiting_follow_recheck' })
        .in('id', gated.map((s) => s.id));
    }
  } catch (err) {
    console.error(`[Instagram DM Error] Failed to process message event from ${senderId}:`, err);
  }
}


export async function initializeAccountIfNeeded(): Promise<{ success: boolean; error?: string }> {
  try {
    const { count, error: countError } = await supabase
      .from('accounts')
      .select('id', { count: 'exact', head: true });

    if (countError) {
      return { success: false, error: `Database check failed: ${countError.message}` };
    }

    if (count && count > 0) {
      return { success: true };
    }

    // Optional: auto-connect from a token pasted into env (Unified login SYSTEM_USER token).
    const token = process.env.META_INITIAL_ACCESS_TOKEN;
    if (!token) {
      return {
        success: false,
        error: 'No Instagram account connected yet. Open Settings and click "Connect Instagram".',
      };
    }

    const { username } = await saveConnectedAccount(token);
    console.log(`[Auto-Init] Connected Instagram account from env token: @${username}`);
    return { success: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Auto-Init Exception] Failed to initialize Instagram account:', err);
    return { success: false, error: `Initialization failed: ${msg}` };
  }
}
