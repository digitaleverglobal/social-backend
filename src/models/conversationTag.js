import { DataTypes, Model } from 'sequelize';

export default (sequelize) => {
  class ConversationTag extends Model {}

  ConversationTag.init(
    {
      conversation_id: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, primaryKey: true },
      tag_id: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, primaryKey: true },
    },
    {
      sequelize,
      modelName: 'ConversationTag',
      tableName: 'conversation_tags',
      underscored: true,
      updatedAt: false,
      indexes: [{ fields: ['tag_id'] }],
    },
  );

  return ConversationTag;
};
