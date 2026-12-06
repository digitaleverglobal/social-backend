import { DataTypes, Model } from 'sequelize';

export default (sequelize) => {
  class Note extends Model {
    static associate(models) {
      Note.belongsTo(models.Conversation, { foreignKey: 'conversation_id', as: 'conversation' });
      Note.belongsTo(models.User, { foreignKey: 'user_id', as: 'author' });
    }
  }

  Note.init(
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      conversation_id: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      user_id: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      body: { type: DataTypes.TEXT, allowNull: false, validate: { notEmpty: true } },
    },
    {
      sequelize,
      modelName: 'Note',
      tableName: 'notes',
      underscored: true,
      indexes: [{ fields: ['conversation_id', 'created_at'] }],
    },
  );

  return Note;
};
