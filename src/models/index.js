import { Sequelize } from 'sequelize';
import dbConfig from '../config/database.cjs';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

import defineUser from './user.js';
import defineRefreshToken from './refreshToken.js';
import defineChannel from './channel.js';
import defineContact from './contact.js';
import defineConversation from './conversation.js';
import defineMessage from './message.js';
import defineNote from './note.js';
import defineTag from './tag.js';
import defineConversationTag from './conversationTag.js';
import defineQuickReply from './quickReply.js';
import defineWebhookLog from './webhookLog.js';

const dbEnv = dbConfig[config.env] || dbConfig.development;

export const sequelize = new Sequelize(dbEnv.database, dbEnv.username, dbEnv.password, {
  ...dbEnv,
  logging: config.logLevel === 'debug' ? (sql) => logger.debug(sql) : false,
});

const models = {
  User: defineUser(sequelize),
  RefreshToken: defineRefreshToken(sequelize),
  Channel: defineChannel(sequelize),
  Contact: defineContact(sequelize),
  Conversation: defineConversation(sequelize),
  Message: defineMessage(sequelize),
  Note: defineNote(sequelize),
  Tag: defineTag(sequelize),
  ConversationTag: defineConversationTag(sequelize),
  QuickReply: defineQuickReply(sequelize),
  WebhookLog: defineWebhookLog(sequelize),
};

Object.values(models).forEach((model) => model.associate?.(models));

export const {
  User,
  RefreshToken,
  Channel,
  Contact,
  Conversation,
  Message,
  Note,
  Tag,
  ConversationTag,
  QuickReply,
  WebhookLog,
} = models;

export default models;
