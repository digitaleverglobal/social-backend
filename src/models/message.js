import { DataTypes, Model } from 'sequelize';
import { MESSAGE_TYPES } from '../utils/messageHelpers.js';

export const MESSAGE_STATUSES = ['received', 'pending', 'sent', 'delivered', 'read', 'failed'];

export default (sequelize) => {
  class Message extends Model {
    static associate(models) {
      Message.belongsTo(models.Conversation, { foreignKey: 'conversation_id', as: 'conversation' });
      Message.belongsTo(models.User, { foreignKey: 'sent_by', as: 'sender' });
    }
  }

  Message.init(
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      conversation_id: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      direction: { type: DataTypes.ENUM('in', 'out'), allowNull: false },
      type: { type: DataTypes.ENUM(...MESSAGE_TYPES), allowNull: false, defaultValue: 'text' },
      content: { type: DataTypes.TEXT, allowNull: true },
      media_url: { type: DataTypes.TEXT, allowNull: true },
      media_mime: { type: DataTypes.STRING(120), allowNull: true },
      // location coords, template payload, reactions, reply_to, file name, etc.
      metadata: { type: DataTypes.JSON, allowNull: true },
      // Unique → webhook idempotency. NULL while an outgoing message is still pending.
      platform_message_id: { type: DataTypes.STRING(191), allowNull: true, unique: true },
      status: { type: DataTypes.ENUM(...MESSAGE_STATUSES), allowNull: false, defaultValue: 'received' },
      error: { type: DataTypes.TEXT, allowNull: true },
      sent_by: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      // Platform timestamp (when the message was actually sent/received)
      sent_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      sequelize,
      modelName: 'Message',
      tableName: 'messages',
      underscored: true,
      indexes: [
        { fields: ['conversation_id', 'id'] },
        { fields: ['conversation_id', 'direction', 'status'] },
        { fields: ['created_at'] },
      ],
    },
  );

  return Message;
};
