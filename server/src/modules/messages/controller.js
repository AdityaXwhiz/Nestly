import { messagesService } from './service.js';
import { realtimeBroker } from '../../infrastructure/realtime.js';

export const messagesController = {
  async getUnreadCount(req, res, next) {
    try {
      const result = await messagesService.getUnreadCount(req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listConversations(req, res, next) {
    try {
      const result = await messagesService.listConversations(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async startConversation(req, res, next) {
    try {
      const result = await messagesService.startConversation(req.body, req.user);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listMessages(req, res, next) {
    try {
      const result = await messagesService.listMessages(req.params.id, req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async sendMessage(req, res, next) {
    try {
      const result = await messagesService.sendMessage(req.params.id, req.body, req.user);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },

  async markRead(req, res, next) {
    try {
      const result = await messagesService.markRead(req.params.id, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  streamEvents(req, res) {
    realtimeBroker.subscribeUserSse(req.user.id, req, res);
  },
};
