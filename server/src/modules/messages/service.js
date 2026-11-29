import { messagesRepository } from './repository.js';
import { propertiesService } from '../properties/service.js';
import { servicesService } from '../services/service.js';
import { ordersService } from '../orders/service.js';
import { usersService } from '../users/service.js';
import { notificationsService } from '../notifications/service.js';
import { realtimeBroker } from '../../infrastructure/realtime.js';
import { withTx } from '../../infrastructure/postgres.js';
import { AppError } from '../../errors/AppError.js';

function buildPreview(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > 140 ? `${clean.slice(0, 137)}...` : clean;
}

function assertParticipant(conversation, userId) {
  if (!conversation) {
    throw new AppError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found');
  }
  if (conversation.customer_id !== userId && conversation.counterparty_id !== userId) {
    throw new AppError('FORBIDDEN', 403, 'You do not have access to this conversation');
  }
}

async function resolveOrderParticipants(order) {
  const counterparties = new Map(); // userId -> { role, label }
  let primaryHostId = null;

  for (const item of order.items || []) {
    if (item.resource_type === 'PROPERTY') {
      const prop = await propertiesService.findPropertyInternal(item.resource_id);
      if (prop?.host_id) {
        primaryHostId = prop.host_id;
        counterparties.set(prop.host_id, { role: 'HOST', label: item.title || prop.title });
      }
    } else if (item.resource_type === 'SERVICE') {
      const ownerId = await servicesService.resolveServiceOwnerUserId(item.resource_id);
      if (ownerId && !counterparties.has(ownerId)) {
        counterparties.set(ownerId, { role: 'PROVIDER', label: item.title || 'Event service' });
      }
    }
  }

  return { counterparties, primaryHostId };
}

async function enrichConversations(conversations, viewerUserId) {
  if (!conversations || conversations.length === 0) return [];

  const userIds = [];
  const propertyIds = [];
  const serviceIds = [];

  for (const c of conversations) {
    userIds.push(c.customer_id, c.counterparty_id);
    if (c.context_type === 'PROPERTY') propertyIds.push(c.context_id);
    if (c.context_type === 'SERVICE') serviceIds.push(c.context_id);
  }

  const [participantsMap, propMetaMap, svcMetaMap] = await Promise.all([
    usersService.getPublicParticipantsMap(userIds),
    propertyIds.length > 0 ? propertiesService.getDisplayMetadataMap(propertyIds) : new Map(),
    serviceIds.length > 0 ? servicesService.getDisplayMetadataMap(serviceIds) : new Map(),
  ]);

  return conversations.map((c) => {
    const otherId = c.customer_id === viewerUserId ? c.counterparty_id : c.customer_id;
    const other = participantsMap.get(otherId) || {
      id: otherId,
      display_name: 'Nestly Member',
      first_name: 'Member',
      avatar_url: null,
      role: 'CUSTOMER',
    };

    let contextMeta = {
      type: c.context_type,
      id: c.context_id,
      title: c.subject || 'Nestly Conversation',
      subtitle: null,
      image_url: null,
      href: '/messages',
    };

    if (c.context_type === 'PROPERTY') {
      const pm = propMetaMap.get(c.context_id);
      contextMeta = {
        type: 'PROPERTY',
        id: c.context_id,
        title: pm?.title || c.subject || 'Venue inquiry',
        subtitle: pm?.city || null,
        image_url: pm?.cover_image_url || null,
        href: `/properties/${c.context_id}`,
      };
    } else if (c.context_type === 'SERVICE') {
      const sm = svcMetaMap.get(c.context_id);
      contextMeta = {
        type: 'SERVICE',
        id: c.context_id,
        title: sm?.title || c.subject || 'Event service inquiry',
        subtitle: sm?.provider_business_name || null,
        image_url: sm?.cover_image_url || null,
        href: `/services/${c.context_id}`,
      };
    } else if (c.context_type === 'ORDER') {
      contextMeta = {
        type: 'ORDER',
        id: c.context_id,
        title: c.subject || `Order #${c.context_id.slice(0, 8).toUpperCase()}`,
        subtitle: 'Booked event',
        image_url: null,
        href: `/orders/${c.context_id}`,
      };
    }

    return {
      id: c.id,
      context_type: c.context_type,
      context_id: c.context_id,
      subject: c.subject,
      last_message_at: c.last_message_at,
      last_message_preview: c.last_message_preview,
      unread_count: Number(c.unread_count || 0),
      created_at: c.created_at,
      updated_at: c.updated_at,
      other_participant: other,
      context: contextMeta,
    };
  });
}

export const messagesService = {
  async getUnreadCount(user) {
    const unreadCount = await messagesRepository.countTotalUnreadForUser(user.id);
    return { unread_count: unreadCount };
  },

  async listConversations(query = {}, user) {
    const page = Number(query.page || 1);
    const limit = Math.min(Number(query.limit || 20), 50);
    const offset = (page - 1) * limit;

    const [{ conversations, total }, totalUnread] = await Promise.all([
      messagesRepository.listConversationsForUser({
        userId: user.id,
        contextType: query.context_type || null,
        limit,
        offset,
      }),
      messagesRepository.countTotalUnreadForUser(user.id),
    ]);

    const enriched = await enrichConversations(conversations, user.id);

    return {
      conversations: enriched,
      unread_count: totalUnread,
      pagination: {
        page,
        limit,
        total,
        has_more: offset + conversations.length < total,
      },
    };
  },

  async startConversation({ context_type, context_id, counterparty_id, initial_message }, user) {
    let customerId = user.id;
    let counterpartyId = null;
    let subject = '';

    if (context_type === 'PROPERTY') {
      const prop = await propertiesService.findPropertyInternal(context_id);
      if (!prop || prop.status !== 'ACTIVE') {
        throw new AppError('PROPERTY_NOT_FOUND', 404, 'Venue not found or unavailable');
      }
      if (prop.host_id === user.id) {
        throw new AppError('SELF_MESSAGE_NOT_ALLOWED', 400, 'You cannot message yourself about your own venue');
      }
      customerId = user.id;
      counterpartyId = prop.host_id;
      subject = prop.title;
    } else if (context_type === 'SERVICE') {
      const svc = await servicesService.findServiceInternal(context_id);
      if (!svc || svc.status !== 'ACTIVE') {
        throw new AppError('SERVICE_NOT_FOUND', 404, 'Event service not found or unavailable');
      }
      const ownerId = await servicesService.resolveServiceOwnerUserId(context_id);
      if (!ownerId) {
        throw new AppError('PROVIDER_NOT_FOUND', 404, 'Service provider not found');
      }
      if (ownerId === user.id) {
        throw new AppError('SELF_MESSAGE_NOT_ALLOWED', 400, 'You cannot message yourself about your own service');
      }
      customerId = user.id;
      counterpartyId = ownerId;
      subject = svc.title;
    } else if (context_type === 'ORDER') {
      const order = await ordersService.findOrderInternal(context_id);
      if (!order) {
        throw new AppError('ORDER_NOT_FOUND', 404, 'Order not found');
      }
      const { counterparties, primaryHostId } = await resolveOrderParticipants(order);

      if (order.user_id === user.id) {
        customerId = order.user_id;
        if (counterparty_id) {
          if (!counterparties.has(counterparty_id)) {
            throw new AppError('FORBIDDEN', 403, 'Selected recipient is not a participant on this order');
          }
          counterpartyId = counterparty_id;
        } else {
          counterpartyId = primaryHostId || counterparties.keys().next().value || null;
        }
      } else if (counterparties.has(user.id)) {
        customerId = order.user_id;
        counterpartyId = user.id;
      } else {
        throw new AppError('FORBIDDEN', 403, 'You are not a participant on this order');
      }

      if (!counterpartyId || customerId === counterpartyId) {
        throw new AppError('SELF_MESSAGE_NOT_ALLOWED', 400, 'Unable to resolve conversation recipient');
      }
      const label = counterparties.get(counterpartyId)?.label;
      subject = label
        ? `${label} · Order #${order.id.slice(0, 8).toUpperCase()}`
        : `Order #${order.id.slice(0, 8).toUpperCase()}`;
    }

    const preview = buildPreview(initial_message);

    const { conversation, message } = await withTx(async (tx) => {
      const conv = await messagesRepository.upsertConversation(
        {
          customerId,
          counterpartyId,
          contextType: context_type,
          contextId: context_id,
          subject,
          preview,
          senderId: user.id,
        },
        tx,
      );

      const msg = await messagesRepository.insertMessage(
        {
          conversationId: conv.id,
          senderId: user.id,
          body: initial_message,
        },
        tx,
      );

      const touched = await messagesRepository.touchConversationOnNewMessage(
        {
          conversationId: conv.id,
          senderId: user.id,
          isSenderCustomer: conv.customer_id === user.id,
          preview,
          messageCreatedAt: msg.created_at,
        },
        tx,
      );

      return { conversation: touched || conv, message: msg };
    });

    await this._notifyAndBroadcastNewMessage(conversation, message, user.id);

    const [enriched] = await enrichConversations([conversation], user.id);
    const participantsMap = await usersService.getPublicParticipantsMap([user.id]);
    const senderInfo = participantsMap.get(user.id);

    return {
      conversation: enriched,
      message: {
        ...message,
        sender_name: senderInfo?.display_name || 'Nestly Member',
        sender_avatar_url: senderInfo?.avatar_url || null,
        is_mine: true,
      },
    };
  },

  async listMessages(conversationId, query = {}, user) {
    const conversation = await messagesRepository.findConversationById(conversationId);
    assertParticipant(conversation, user.id);

    const limit = Math.min(Number(query.limit || 50), 100);
    const { messages, hasMore } = await messagesRepository.listMessages({
      conversationId,
      limit,
      before: query.before || null,
    });

    // Opening the thread marks incoming messages read for this participant
    await messagesRepository.markConversationRead({ conversationId, userId: user.id });
    const unreadCount = await messagesRepository.countTotalUnreadForUser(user.id);

    realtimeBroker
      .publishUserEvent(user.id, 'conversation.read', {
        conversation_id: conversationId,
        unread_count: unreadCount,
      })
      .catch(() => {});

    const participantIds = [conversation.customer_id, conversation.counterparty_id];
    const [participantsMap, [enrichedConv]] = await Promise.all([
      usersService.getPublicParticipantsMap(participantIds),
      enrichConversations([{ ...conversation, unread_count: 0 }], user.id),
    ]);

    return {
      conversation: enrichedConv,
      messages: messages.map((m) => {
        const sender = participantsMap.get(m.sender_id);
        return {
          ...m,
          sender_name: sender?.display_name || 'Nestly Member',
          sender_avatar_url: sender?.avatar_url || null,
          is_mine: m.sender_id === user.id,
        };
      }),
      unread_count: unreadCount,
      pagination: {
        limit,
        has_more: hasMore,
        oldest_cursor: messages.length > 0 ? messages[0].created_at : null,
      },
    };
  },

  async sendMessage(conversationId, { body }, user) {
    const existing = await messagesRepository.findConversationById(conversationId);
    assertParticipant(existing, user.id);

    const preview = buildPreview(body);

    const { conversation, message } = await withTx(async (tx) => {
      const msg = await messagesRepository.insertMessage(
        {
          conversationId,
          senderId: user.id,
          body,
        },
        tx,
      );

      const touched = await messagesRepository.touchConversationOnNewMessage(
        {
          conversationId,
          senderId: user.id,
          isSenderCustomer: existing.customer_id === user.id,
          preview,
          messageCreatedAt: msg.created_at,
        },
        tx,
      );

      return { conversation: touched || existing, message: msg };
    });

    await this._notifyAndBroadcastNewMessage(conversation, message, user.id);

    const participantsMap = await usersService.getPublicParticipantsMap([user.id]);
    const senderInfo = participantsMap.get(user.id);

    return {
      message: {
        ...message,
        sender_name: senderInfo?.display_name || 'Nestly Member',
        sender_avatar_url: senderInfo?.avatar_url || null,
        is_mine: true,
      },
    };
  },

  async markRead(conversationId, user) {
    const existing = await messagesRepository.findConversationById(conversationId);
    assertParticipant(existing, user.id);

    await messagesRepository.markConversationRead({ conversationId, userId: user.id });
    const unreadCount = await messagesRepository.countTotalUnreadForUser(user.id);

    realtimeBroker
      .publishUserEvent(user.id, 'conversation.read', {
        conversation_id: conversationId,
        unread_count: unreadCount,
      })
      .catch(() => {});

    return {
      conversation_id: conversationId,
      unread_count: unreadCount,
    };
  },

  async _notifyAndBroadcastNewMessage(conversation, message, senderUserId) {
    const recipientUserId =
      conversation.customer_id === senderUserId
        ? conversation.counterparty_id
        : conversation.customer_id;

    const [participantsMap, recipientUnread, senderUnread] = await Promise.all([
      usersService.getPublicParticipantsMap([senderUserId]),
      messagesRepository.countTotalUnreadForUser(recipientUserId),
      messagesRepository.countTotalUnreadForUser(senderUserId),
    ]);

    const sender = participantsMap.get(senderUserId);
    const senderName = sender?.display_name || 'Nestly Member';
    const baseMessagePayload = {
      id: message.id,
      conversation_id: conversation.id,
      sender_id: senderUserId,
      sender_name: senderName,
      sender_avatar_url: sender?.avatar_url || null,
      body: message.body,
      created_at: message.created_at,
    };

    // Push live SSE event to recipient
    await realtimeBroker.publishUserEvent(recipientUserId, 'message.new', {
      conversation_id: conversation.id,
      subject: conversation.subject,
      context_type: conversation.context_type,
      context_id: conversation.context_id,
      message: { ...baseMessagePayload, is_mine: false },
      unread_count: recipientUnread,
    });

    // Push live SSE event to sender's other open tabs
    await realtimeBroker.publishUserEvent(senderUserId, 'message.new', {
      conversation_id: conversation.id,
      subject: conversation.subject,
      context_type: conversation.context_type,
      context_id: conversation.context_id,
      message: { ...baseMessagePayload, is_mine: true },
      unread_count: senderUnread,
    });

    // Persist in-app notification for recipient (which also pushes notification.new over SSE)
    await notificationsService
      .recordInAppNotification({
        userId: recipientUserId,
        eventId: message.id,
        eventType: 'message.received',
        payload: {
          conversationId: conversation.id,
          senderName,
          subject: conversation.subject,
          preview: buildPreview(message.body),
          message: `New message from ${senderName} regarding "${conversation.subject}": ${buildPreview(message.body)}`,
        },
      })
      .catch(() => {});
  },
};
