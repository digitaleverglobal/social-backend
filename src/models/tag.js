import { DataTypes, Model } from 'sequelize';

export default (sequelize) => {
  class Tag extends Model {
    static associate(models) {
      Tag.belongsToMany(models.Conversation, {
        through: models.ConversationTag,
        foreignKey: 'tag_id',
        otherKey: 'conversation_id',
        as: 'conversations',
      });
    }
  }

  Tag.init(
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      name: { type: DataTypes.STRING(50), allowNull: false, unique: true, validate: { notEmpty: true } },
      color: { type: DataTypes.STRING(20), allowNull: false, defaultValue: '#6366f1' },
    },
    { sequelize, modelName: 'Tag', tableName: 'tags', underscored: true },
  );

  return Tag;
};
