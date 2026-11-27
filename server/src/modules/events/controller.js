import { eventsService } from './service.js';

export const eventsController = {
  async createEvent(req, res, next) {
    try {
      const event = await eventsService.createEvent(req.body, req.user);
      res.status(201).json({ event });
    } catch (err) {
      next(err);
    }
  },

  async listMyEvents(req, res, next) {
    try {
      const result = await eventsService.listMyEvents(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async getEvent(req, res, next) {
    try {
      const event = await eventsService.getEventById(req.params.id, req.user);
      res.status(200).json({ event });
    } catch (err) {
      next(err);
    }
  },

  async updateEvent(req, res, next) {
    try {
      const event = await eventsService.updateEvent(req.params.id, req.body, req.user);
      res.status(200).json({ event });
    } catch (err) {
      next(err);
    }
  },

  async deleteEvent(req, res, next) {
    try {
      const result = await eventsService.deleteEvent(req.params.id, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
};
