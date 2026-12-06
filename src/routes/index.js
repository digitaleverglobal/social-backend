import { Router } from 'express';
import { body, param, query } from 'express-validator';
import { authenticate, authorize } from '../middlewares/auth.js';
import { validate } from '../middlewares/validate.js';
import { authLimiter, loginAccountLimiter, sendLimiter } from '../middlewares/rateLimiters.js';
import { requireTrustedOrigin } from '../middlewares/originGuard.js';
import { uploadAttachment } from '../middlewares/upload.js';
import { asyncHandler as h } from '../utils/asyncHandler.js';

import * as auth from '../controllers/authController.js';
import * as users from '../controllers/userController.js';
import * as channels from '../controllers/channelController.js';
import * as conversations from '../controllers/conversationController.js';
import * as tags from '../controllers/tagController.js';
import * as quickReplies from '../controllers/quickReplyController.js';
import * as dashboard from '../controllers/dashboardController.js';
import * as webhookLogs from '../controllers/webhookLogController.js';

const router = Router();
const id = (name = 'id') => param(name).isInt({ min: 1 }).toInt();
const password = (field = 'password') =>
  body(field).isString().isLength({ min: 8, max: 128 }).withMessage('Password must be 8–128 characters');

/* ------------------------------- Auth ------------------------------- */
// Cookie-bearing auth endpoints only accept browser requests from CLIENT_URL
router.use('/auth', requireTrustedOrigin);
router.post(
  '/auth/login',
  authLimiter,
  validate([
    body('email').isEmail().isLength({ max: 254 }).withMessage('Valid email required'),
    body('password').isString().isLength({ min: 1, max: 256 }),
  ]),
  loginAccountLimiter,
  h(auth.login),
);
router.post(
  '/auth/register',
  authLimiter,
  validate([
    body('name').isString().trim().isLength({ min: 1, max: 120 }).withMessage('Name is required'),
    body('email').isEmail().withMessage('Valid email required'),
    password(),
  ]),
  h(auth.register),
);
router.post('/auth/refresh', authLimiter, h(auth.refresh));
router.post('/auth/logout', h(auth.logout));

// Everything below requires a valid access token
router.use(authenticate);

router.get('/auth/me', h(auth.me));
router.patch(
  '/auth/me',
  validate([
    body('name').optional().isString().trim().isLength({ min: 1, max: 120 }),
    body('password').optional().isString().isLength({ min: 8, max: 128 }),
    body('current_password').optional().isString(),
  ]),
  h(auth.updateProfile),
);

/* ------------------------------- Users ------------------------------ */
router.get('/users/assignable', h(users.listAssignable));
router.get('/users', authorize('admin'), h(users.list));
router.post(
  '/users',
  authorize('admin'),
  validate([
    body('name').isString().trim().isLength({ min: 1, max: 120 }),
    body('email').isEmail().normalizeEmail({ gmail_remove_dots: false }),
    password(),
    body('role').isIn(['admin', 'agent']),
  ]),
  h(users.create),
);
router.patch(
  '/users/:id',
  authorize('admin'),
  validate([
    id(),
    body('name').optional().isString().trim().isLength({ min: 1, max: 120 }),
    body('email').optional().isEmail(),
    body('password').optional({ values: 'falsy' }).isString().isLength({ min: 8, max: 128 }),
    body('role').optional().isIn(['admin', 'agent']),
    body('is_active').optional().isBoolean().toBoolean(),
  ]),
  h(users.update),
);
router.delete('/users/:id', authorize('admin'), validate([id()]), h(users.remove));

/* ------------------------------ Channels ---------------------------- */
router.get('/channels', h(channels.list));
router.get('/channels/webhook-info', authorize('admin'), h(channels.webhookInfo));
router.get('/channels/:id/templates', validate([id()]), h(channels.templates));
router.post(
  '/channels',
  authorize('admin'),
  validate([
    body('platform').isIn(['messenger', 'instagram', 'whatsapp']),
    body('external_id').isString().trim().notEmpty().isLength({ max: 64 }),
    body('name').isString().trim().notEmpty().isLength({ max: 150 }),
    body('access_token').isString().trim().isLength({ min: 20 }).withMessage('A valid access token is required'),
    body('meta').optional().isObject(),
    body('skip_verify').optional().isBoolean().toBoolean(),
  ]),
  h(channels.create),
);
router.patch(
  '/channels/:id',
  authorize('admin'),
  validate([
    id(),
    body('name').optional().isString().trim().notEmpty(),
    body('status').optional().isIn(['active', 'inactive']),
    body('access_token').optional({ values: 'falsy' }).isString().isLength({ min: 20 }),
    body('meta').optional().isObject(),
  ]),
  h(channels.update),
);
router.post('/channels/:id/test', authorize('admin'), validate([id()]), h(channels.test));
router.delete('/channels/:id', authorize('admin'), validate([id()]), h(channels.remove));

/* --------------------------- Conversations -------------------------- */
router.get(
  '/conversations',
  validate([
    query('platform').optional({ values: 'falsy' }).isIn(['messenger', 'instagram', 'whatsapp']),
    query('status').optional({ values: 'falsy' }).isIn(['open', 'pending', 'resolved']),
    query('assigned').optional({ values: 'falsy' }).isIn(['me', 'unassigned']),
    query('search').optional().isString().isLength({ max: 100 }),
    query('tag_id').optional({ values: 'falsy' }).isInt({ min: 1 }),
    query('page').optional().isInt({ min: 1 }),
    query('cursor').optional().isString().isLength({ max: 200 }),
    query('limit').optional().isInt({ min: 1, max: 100 }),
  ]),
  h(conversations.list),
);
router.get('/conversations/:id', validate([id()]), h(conversations.show));
router.patch(
  '/conversations/:id/status',
  validate([id(), body('status').isIn(['open', 'pending', 'resolved'])]),
  h(conversations.updateStatus),
);
router.post(
  '/conversations/:id/assign',
  validate([
    id(),
    body('user_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
    body('note').optional({ values: 'null' }).isString().isLength({ max: 2000 }),
  ]),
  h(conversations.assign),
);
router.post('/conversations/:id/read', validate([id()]), h(conversations.markRead));
router.get(
  '/conversations/:id/messages',
  validate([id(), query('before').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 100 })]),
  h(conversations.messages),
);
router.post(
  '/conversations/:id/messages',
  sendLimiter,
  uploadAttachment,
  validate([id(), body('text').optional().isString().isLength({ max: 4096 })]),
  h(conversations.send),
);
router.post(
  '/conversations/:id/messages/:messageId/retry',
  sendLimiter,
  validate([id(), id('messageId')]),
  h(conversations.retry),
);
router.post(
  '/conversations/:id/template',
  sendLimiter,
  validate([
    id(),
    body('name').isString().notEmpty(),
    body('language').isString().notEmpty(),
    body('components').optional().isArray(),
    body('preview_text').optional().isString().isLength({ max: 4096 }),
  ]),
  h(conversations.sendTemplateMessage),
);
router.get('/conversations/:id/notes', validate([id()]), h(conversations.listNotes));
router.post(
  '/conversations/:id/notes',
  validate([id(), body('body').isString().trim().isLength({ min: 1, max: 5000 })]),
  h(conversations.addNote),
);
router.delete('/conversations/:id/notes/:noteId', validate([id(), id('noteId')]), h(conversations.deleteNote));
router.post(
  '/conversations/:id/tags',
  validate([id(), body('tag_id').isInt({ min: 1 }).toInt()]),
  h(conversations.addTag),
);
router.delete('/conversations/:id/tags/:tagId', validate([id(), id('tagId')]), h(conversations.removeTag));

/* -------------------------------- Tags ------------------------------ */
const tagRules = [
  body('name').optional().isString().trim().isLength({ min: 1, max: 50 }),
  body('color').optional().matches(/^#[0-9a-fA-F]{6}$/).withMessage('Color must be a hex value like #10b981'),
];
router.get('/tags', h(tags.list));
router.post('/tags', validate([body('name').isString().trim().notEmpty(), ...tagRules]), h(tags.create));
router.patch('/tags/:id', authorize('admin'), validate([id(), ...tagRules]), h(tags.update));
router.delete('/tags/:id', authorize('admin'), validate([id()]), h(tags.remove));

/* ---------------------------- Quick replies ------------------------- */
router.get('/quick-replies', h(quickReplies.list));
router.post(
  '/quick-replies',
  validate([
    body('shortcut').isString().trim().matches(/^\/?[a-zA-Z0-9_-]{1,49}$/).withMessage('Shortcut: letters, numbers, - and _'),
    body('title').isString().trim().isLength({ min: 1, max: 120 }),
    body('body').isString().trim().isLength({ min: 1, max: 4096 }),
  ]),
  h(quickReplies.create),
);
router.patch(
  '/quick-replies/:id',
  validate([
    id(),
    body('shortcut').optional().isString().trim().matches(/^\/?[a-zA-Z0-9_-]{1,49}$/),
    body('title').optional().isString().trim().isLength({ min: 1, max: 120 }),
    body('body').optional().isString().trim().isLength({ min: 1, max: 4096 }),
  ]),
  h(quickReplies.update),
);
router.delete('/quick-replies/:id', validate([id()]), h(quickReplies.remove));

/* ---------------------------- Webhook logs -------------------------- */
router.get(
  '/webhook-logs',
  authorize('admin'),
  validate([
    query('processed').optional().isIn(['true', 'false']),
    query('object_type').optional().isIn(['page', 'instagram', 'whatsapp_business_account']),
    query('page').optional().isInt({ min: 1 }),
    query('limit').optional().isInt({ min: 1, max: 100 }),
  ]),
  h(webhookLogs.list),
);
router.get('/webhook-logs/:id', authorize('admin'), validate([id()]), h(webhookLogs.show));
router.post('/webhook-logs/:id/replay', authorize('admin'), validate([id()]), h(webhookLogs.replay));

/* ------------------------------ Dashboard --------------------------- */
router.get(
  '/dashboard/stats',
  validate([query('days').optional().isInt({ min: 1, max: 365 }), query('tz_offset').optional().isInt({ min: -840, max: 840 })]),
  h(dashboard.stats),
);

export default router;
