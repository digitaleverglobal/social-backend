import express, { Router } from 'express';
import * as webhook from '../controllers/webhookController.js';
import { webhookLimiter } from '../middlewares/rateLimiters.js';

const router = Router();

router.get('/', webhookLimiter, webhook.verify);
// Raw body: the signature must be computed over the exact bytes Meta sent.
router.post('/', webhookLimiter, express.raw({ type: '*/*', limit: '5mb' }), webhook.receive);

export default router;
