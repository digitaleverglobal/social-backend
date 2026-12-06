import { DataTypes, Model } from 'sequelize';
import { PLATFORMS } from './channel.js';

export default (sequelize) => {
  class Contact extends Model {
    static associate(models) {
      Contact.belongsTo(models.Channel, { foreignKey: 'channel_id', as: 'channel' });
      Contact.hasMany(models.Conversation, { foreignKey: 'contact_id', as: 'conversations' });
    }
  }

  Contact.init(
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      channel_id: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      platform: { type: DataTypes.ENUM(...PLATFORMS), allowNull: false },
      // PSID (Messenger) · IGSID (Instagram) · wa_id (WhatsApp)
      platform_user_id: { type: DataTypes.STRING(128), allowNull: false },
      name: { type: DataTypes.STRING(190), allowNull: true },
      username: { type: DataTypes.STRING(190), allowNull: true },
      phone: { type: DataTypes.STRING(32), allowNull: true },
      avatar_url: { type: DataTypes.TEXT, allowNull: true },
      profile_fetched_at: { type: DataTypes.DATE, allowNull: true },
    },
    {
      sequelize,
      modelName: 'Contact',
      tableName: 'contacts',
      underscored: true,
      indexes: [
        { unique: true, fields: ['channel_id', 'platform_user_id'] },
        { fields: ['name'] },
      ],
    },
  );

  return Contact;
};
