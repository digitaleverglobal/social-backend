import { DataTypes, Model } from 'sequelize';
import { PLATFORMS } from './channel.js';

export const CONVERSATION_STATUSES = ['open', 'pending', 'resolved'];

export default (sequelize) => {
  class Conversation extends Model {
    static associate(models) {
      Conversation.belongsTo(models.Channel, { foreignKey: 'channel_id', as: 'channel' });
      Conversation.belongsTo(models.Contact, { foreignKey: 'contact_id', as: 'contact' });
      Conversation.belongsTo(models.User, { foreignKey: 'assigned_to', as: 'assignee' });
      Conversation.hasMany(models.Message, { foreignKey: 'conversation_id', as: 'messages' });
      Conversation.hasMany(models.Note, { foreignKey: 'conversation_id', as: 'notes' });
      Conversation.belongsToMany(models.Tag, {
        through: models.ConversationTag,
        foreignKey: 'conversation_id',
        otherKey: 'tag_id',
        as: 'tags',
      });
    }
  }

  Conversation.init(
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      channel_id: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      contact_id: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      platform: { type: DataTypes.ENUM(...PLATFORMS), allowNull: false },
      status: { type: DataTypes.ENUM(...CONVERSATION_STATUSES), allowNull: false, defaultValue: 'open' },
      assigned_to: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      unread_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      last_message_at: { type: DataTypes.DATE, allowNull: true },
      last_message_preview: { type: DataTypes.STRING(255), allowNull: true },
      last_message_direction: { type: DataTypes.ENUM('in', 'out'), allowNull: true },
      // Drives the 24h customer service window
      last_inbound_at: { type: DataTypes.DATE, allowNull: true },
      // Drive "average first response time"
      first_inbound_at: { type: DataTypes.DATE, allowNull: true },
      first_response_at: { type: DataTypes.DATE, allowNull: true },
      resolved_at: { type: DataTypes.DATE, allowNull: true },
    },
    {
      sequelize,
      modelName: 'Conversation',
      tableName: 'conversations',
      underscored: true,
      indexes: [
        { unique: true, fields: ['channel_id', 'contact_id'] },
        { fields: ['status', 'last_message_at'] },
        { fields: ['assigned_to', 'status'] },
        { fields: ['platform'] },
        { fields: ['last_message_at'] },
      ],
    },
  );

  return Conversation;
};
