import { DataTypes, Model } from 'sequelize';

export default (sequelize) => {
  class WebhookLog extends Model {}

  WebhookLog.init(
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      // page | instagram | whatsapp_business_account
      object_type: { type: DataTypes.STRING(50), allowNull: true },
      payload: { type: DataTypes.JSON, allowNull: false },
      signature_valid: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      processed: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      error: { type: DataTypes.TEXT, allowNull: true },
    },
    {
      sequelize,
      modelName: 'WebhookLog',
      tableName: 'webhook_logs',
      underscored: true,
      updatedAt: false,
      indexes: [{ fields: ['created_at'] }, { fields: ['processed'] }],
    },
  );

  return WebhookLog;
};
