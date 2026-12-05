"use strict";

function getBusinessMessage(update) {
  const message = update && update.business_message;
  if (!message || typeof message.text !== "string" || !message.text.trim()) return null;
  if (!message.business_connection_id || !message.chat?.id || !Number.isInteger(message.message_id)) return null;
  return message;
}

async function processBusinessUpdate({
  update,
  claimEvent,
  analyze,
  updateLead,
  sendBusinessMessage,
  autoReply = false,
}) {
  if (update?.business_connection) {
    return { ignored: true, reason: "business_connection_update" };
  }

  const message = getBusinessMessage(update);
  if (!message) return { ignored: true, reason: "unsupported_update" };

  const eventKey = `telegram:${message.business_connection_id}:${message.chat.id}:${message.message_id}`;
  const claim = claimEvent(eventKey, {
    source: "telegram_business",
    businessConnectionId: message.business_connection_id,
    chatId: message.chat.id,
    messageId: message.message_id,
    customer: message.from?.id || null,
    message: message.text,
  });

  if (!claim.claimed) {
    if (claim.item?.status === "completed") {
      return { duplicate: true, leadId: claim.item.id || null };
    }
    const error = new Error("Telegram event is already processing; retry delivery");
    error.code = "EVENT_IN_PROGRESS";
    throw error;
  }

  try {
    const result = await analyze(message.text);
    const saved = updateLead(claim.item.id, {
      ...result.lead,
      reply: result.reply,
      status: "completed",
      error: null,
    });

    if (result.reply && autoReply) {
      await sendBusinessMessage({
        businessConnectionId: message.business_connection_id,
        chatId: message.chat.id,
        text: result.reply,
      });
    }

    return { processed: true, leadId: saved.id };
  } catch (error) {
    try {
      updateLead(claim.item.id, {
        status: "failed",
        error: String(error?.message || "processing_failed").slice(0, 500),
      });
    } catch {
      // Preserve the original failure; Telegram must receive a retryable response.
    }
    throw error;
  }
}

module.exports = { getBusinessMessage, processBusinessUpdate };
