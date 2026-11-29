import { Router } from 'express';
import { discoverController } from './controller.js';
import { optionalAuthN } from '../../middleware/authN.js';

const router = Router();

// GET /api/v1/discover/home (public, cached; optionalAuthN attaches is_favorite for signed-in users)
router.get('/home', optionalAuthN, discoverController.getHome);

export default router;
