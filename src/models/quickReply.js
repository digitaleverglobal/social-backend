import { DataTypes, Model } from 'sequelize';

export default (sequelize) => {
  class QuickReply extends Model {
    static associate(models) {
      QuickReply.belongsTo(models.User, { foreignKey: 'created_by', as: 'creator' });
    }
  }

  QuickReply.init(
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      // Typed after "/" in the composer, e.g. /hello
      shortcut: { type: DataTypes.STRING(50), allowNull: false, unique: true },
      title: { type: DataTypes.STRING(120), allowNull: false },
      body: { type: DataTypes.TEXT, allowNull: false },
      created_by: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    { sequelize, modelName: 'QuickReply', tableName: 'quick_replies', underscored: true },
  );

  return QuickReply;
};
